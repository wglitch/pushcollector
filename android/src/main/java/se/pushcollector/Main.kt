package se.pushcollector

import android.app.*
import android.app.job.*
import android.content.*
import android.database.sqlite.*
import android.os.Bundle
import android.service.notification.*
import android.widget.*
import java.net.URL
import java.util.UUID
import java.util.concurrent.Executors
import javax.net.ssl.HttpsURLConnection
import org.json.JSONObject

private val disk = Executors.newSingleThreadExecutor()
private val network = Executors.newSingleThreadExecutor()
private val Context.config get() = getSharedPreferences("collector", 0)

private class Store(c: Context): SQLiteOpenHelper(c, "collector.db", null, 4) {
    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("CREATE TABLE queue(payload TEXT, sent INTEGER DEFAULT 0, created INTEGER, source TEXT)")
        onUpgrade(db,1,4)
    }
    override fun onUpgrade(db: SQLiteDatabase, old: Int, new: Int) {
        if(old<2) {
            db.execSQL("ALTER TABLE queue ADD COLUMN posted INTEGER")
            db.execSQL("ALTER TABLE queue ADD COLUMN recovered INTEGER DEFAULT 0")
            db.execSQL("CREATE INDEX queue_match ON queue(source,posted)")
        }
        if(old<4) db.execSQL("CREATE TABLE power(id INTEGER PRIMARY KEY AUTOINCREMENT,stamp INTEGER,payload TEXT,sent INTEGER DEFAULT 0)")
        if(old<3) db.execSQL("ALTER TABLE queue ADD COLUMN observed INTEGER")
    }
}
private val pending=java.util.concurrent.atomic.AtomicBoolean()
private fun Context.scheduleSync() {
    val c=applicationContext
    if(pending.compareAndSet(false,true)) android.os.Handler(android.os.Looper.getMainLooper()).postDelayed({
        pending.set(false)
        c.sync()
    },10000)
}

private class HttpFailure(val code:Int):Exception()
private fun post(address:String,token:String,path:String,data:String):JSONObject {
    val conn=URL("$address/api/$path").openConnection() as HttpsURLConnection
    try {
        conn.instanceFollowRedirects=false
        conn.connectTimeout=10000
        conn.readTimeout=20000
        conn.requestMethod="POST"
        conn.doOutput=true
        conn.setRequestProperty("Authorization","Bearer $token")
        conn.setRequestProperty("Content-Type","application/json")
        conn.outputStream.use { it.write(data.toByteArray()) }
        if(conn.responseCode !in 200..299) throw HttpFailure(conn.responseCode)
        return JSONObject(conn.inputStream.bufferedReader().use { it.readText() })
    } finally { conn.disconnect() }
}

private fun problem(e:Exception)=when(e) {
    is HttpFailure -> "HTTP ${e.code} · "+when(e.code) {
        401,403 -> "Kontrollera skrivnyckeln PC_WRITE"
        404,405 -> "Kontrollera serveradress och API-version"
        429 -> "För många försök, vänta en stund"
        503 -> "Kontrollera serverns databas och inställningar"
        else -> "Servern avvisade anropet"
    }
    is java.net.UnknownHostException -> "Hittar inte servern. Kontrollera adress och nät."
    is java.net.SocketTimeoutException -> "Tidsgränsen överskreds"
    is javax.net.ssl.SSLException -> "Fel vid säker anslutning"
    is SQLiteException -> "Fel i telefonens databas"
    is java.io.IOException -> "Nätverksfel"
    else -> "Oväntat svar eller datafel · "+e.javaClass.simpleName
}

private fun Context.sync(progress:(String)->Unit={},done: () -> Unit = {}) {
    val c=applicationContext
    network.execute {
        var sent=0
        var skipped=0
        fun report(message:String) {
            c.config.edit().putString("status",message).apply()
            progress(message)
        }
        try {
            val settings=c.config.all
            val url=settings["url"] as? String ?: ""
            val token=settings["token"] as? String ?: ""
            if(url.isBlank() || token.isBlank()) return@execute
            var legacy=false
            Store(c).use { store ->
                val db=store.writableDatabase
                var cursor=0L
                while(url==c.config.getString("url","") && token==c.config.getString("token","")) {
                    val batch=org.json.JSONArray()
                    val rows=mutableListOf<Long>()
                    db.rawQuery("SELECT rowid,payload,observed,created,recovered FROM queue WHERE sent=0 AND rowid>? ORDER BY rowid LIMIT 20",arrayOf(cursor.toString())).use { q ->
                        while(q.moveToNext()) {
                            val d=JSONObject(q.getString(1))
                            if(!legacy) {
                                if(!q.isNull(2)) d.put("observed",q.getLong(2))
                                d.put("saved",q.getLong(3)).put("recovered",q.getInt(4))
                            }
                            rows.add(q.getLong(0))
                            batch.put(d)
                            if(legacy) break
                        }
                    }
                    if(rows.isEmpty()) break
                    val ids=try {
                        if(legacy) {
                            val ack=post(url,token,"pushes",batch.getJSONObject(0).toString())
                            check(ack.getString("id")==batch.getJSONObject(0).getString("id"))
                            setOf(ack.getString("id"))
                        } else {
                            val ack=post(url,token,"batch",batch.toString()).getJSONArray("accepted")
                            (0 until ack.length()).map { ack.getString(it) }.toSet()
                        }
                    } catch(e:HttpFailure) {
                        if(!legacy && e.code in listOf(404,405)) { legacy=true; continue }
                        if(legacy && e.code in listOf(400,409,413)) emptySet<String>() else throw e
                    }
                    db.beginTransaction()
                    try {
                        rows.forEachIndexed { i,id ->
                            if(batch.getJSONObject(i).getString("id") in ids)
                                db.execSQL("UPDATE queue SET sent=1 WHERE rowid=?",arrayOf(id))
                            else skipped++
                        }
                        db.setTransactionSuccessful()
                    } finally { db.endTransaction() }
                    sent+=ids.size
                    if(ids.isNotEmpty()) c.config.edit().putString("lastUpload",Health.time()).apply()
                    cursor=rows.last()
                    report("Synkar · $sent bekräftade · $skipped avvisade")
                }
                db.delete("queue","sent=1 AND created<?", arrayOf((System.currentTimeMillis()-604800000L).toString()))
            }
            report(if(skipped==0) "Synk klar · $sent bekräftade" else "$sent bekräftade · $skipped avvisade ligger kvar i kön")
        } catch(e:Exception) {
            val message=problem(e)
            report("$message · $sent bekräftade")
            Health.record(c,"Synk · $message")
        } finally { done() }
    }
}
// Run independently of the notification queue, including on quiet news days.
private fun Context.recordPower() {
    val c=applicationContext
    val pm=c.getSystemService(android.os.PowerManager::class.java) ?: return
    val battery=c.registerReceiver(null,IntentFilter(Intent.ACTION_BATTERY_CHANGED)) ?: return
    val level=battery.getIntExtra("level",-1)
    val scale=battery.getIntExtra("scale",0)
    val plugged=battery.getIntExtra("plugged",-1)
    if(scale<=0 || level !in 0..scale || plugged<0) return
    val percent=100*level/scale
    val status=battery.getIntExtra("status",1)
    val idle=pm.isDeviceIdleMode
    val saver=pm.isPowerSaveMode
    val now=System.currentTimeMillis()
    val state=JSONObject().put("percent",percent).put("plugged",plugged!=0)
        .put("status",status).put("idle",idle).put("saver",saver)
    val description=listOf("$percent %",if(plugged!=0)"Ström ansluten" else "Batteridrift",
        when(status){2->"Laddar";5->"Fulladdad";else->"Laddar inte"},
        if(idle)"Doze aktivt" else "Doze av",if(saver)"Batterisparläge på" else "Batterisparläge av")
    val label=Health.time()+" · "+description.joinToString(" · ")
    disk.execute {
        try {
            Store(c).use { store ->
                val db=store.writableDatabase
                val payload=state.toString()
                val same=db.rawQuery("SELECT stamp,payload FROM power ORDER BY rowid DESC LIMIT 1",null).use {
                    it.moveToFirst() && it.getString(1)==payload && now-it.getLong(0) in 0L..599999L
                }
                if(!same) {
                    db.execSQL("INSERT INTO power(stamp,payload) VALUES(?,?)",arrayOf(now,payload))
                    db.delete("power","stamp<?",arrayOf((now-604800000L).toString()))
                    c.config.edit().putString("powerLabel",label).apply()
                }
            }
        } catch(e:SQLiteException){ Health.record(c,"Kunde inte spara strömläge") }
    }
}

private fun Context.heartbeat() {
    val c=applicationContext
    c.recordPower()
    // Enqueue behind the local sample, without waiting for network on the disk thread.
    disk.execute { network.execute send@{
        val settings=c.config.all
        val url=settings["url"] as? String ?: return@send
        val token=settings["token"] as? String ?: return@send
        if(url.isBlank() || token.isBlank()) return@send
        try {
            val samples=org.json.JSONArray()
            val ids=mutableListOf<Long>()
            Store(c).use { store ->
                store.readableDatabase.rawQuery("SELECT rowid,stamp,payload FROM power WHERE sent=0 ORDER BY rowid DESC LIMIT 40",null).use {
                    while(it.moveToNext()){
                        ids.add(it.getLong(0))
                        samples.put(JSONObject(it.getString(2)).put("at",it.getLong(1)))
                    }
                }
            }
            val body=JSONObject().put("connected",Health.online)
            if(ids.isNotEmpty())body.put("power",samples)
            val reply=post(url,token,"heartbeat",body.toString())
            c.config.edit().putString("heartbeat",Health.time()).apply()
            if(ids.isNotEmpty() && reply.optInt("stored",-1)==ids.size) {
                Store(c).use { it.writableDatabase.execSQL("UPDATE power SET sent=1 WHERE rowid IN ("+ids.joinToString(",")+")") }
            }
        } catch(e:Exception) {
            if(e !is HttpFailure || e.code!=404) Health.record(c,"Livstecken · "+problem(e))
        }
    } }
}
class Retry: JobService() {
    override fun onStartJob(p: JobParameters): Boolean {
        config.edit().putString("check",Health.time()).apply()
        if(Health.online) Listener.current?.scan() else {
            Health.record(this,"Kontroll · saknar anslutning")
            Health.reconnect(this)
        }
        heartbeat()
        sync { jobFinished(p,false) }
        return true
    }
    override fun onStopJob(p: JobParameters) = true
}
private object Health {
    @Volatile var online=false
    @Volatile var revision=0L
    private var requested=-60000L
    fun time()=java.time.LocalDateTime.now().format(java.time.format.DateTimeFormatter.ofPattern("dd/MM HH:mm:ss"))
    @Synchronized fun record(c:Context,event:String) {
        val lines=(time()+"  "+event+"\n"+c.config.getString("history","")).lines().take(30)
        c.config.edit().putString("history",lines.joinToString("\n")).apply()
    }
    fun reconnect(c:Context) {
        val now=android.os.SystemClock.elapsedRealtime()
        val component=ComponentName(c,Listener::class.java)
        if(online || now-requested<30000 || !c.getSystemService(NotificationManager::class.java)
            .isNotificationListenerAccessGranted(component)) return
        requested=now
        runCatching { NotificationListenerService.requestRebind(component) }
            .onSuccess { record(c,"Återanslutning begärd") }
            .onFailure { record(c,"Kunde inte återansluta") }
    }
}
class Listener: NotificationListenerService() {
    private val changes=object:BroadcastReceiver(){
        override fun onReceive(context:Context,intent:Intent){ context.recordPower() }
    }
    override fun onCreate(){
        super.onCreate()
        val filter=IntentFilter(Intent.ACTION_BATTERY_CHANGED)
        filter.addAction(android.os.PowerManager.ACTION_DEVICE_IDLE_MODE_CHANGED)
        filter.addAction(android.os.PowerManager.ACTION_POWER_SAVE_MODE_CHANGED)
        filter.addAction(Intent.ACTION_POWER_CONNECTED)
        filter.addAction(Intent.ACTION_POWER_DISCONNECTED)
        if(android.os.Build.VERSION.SDK_INT>=33)registerReceiver(changes,filter,Context.RECEIVER_NOT_EXPORTED)
        else registerReceiver(changes,filter)
    }
    override fun onListenerConnected() {
        super.onListenerConnected()
        Health.online=true
        Health.record(this,"Ansluten")
        current=this
        heartbeat()
        timer.removeCallbacks(autoCheck)
        timer.postDelayed(autoCheck,60000)
        scan()
    }
    override fun onListenerDisconnected() {
        super.onListenerDisconnected()
        timer.removeCallbacks(autoCheck)
        current=null
        Health.online=false
        heartbeat()
        Health.record(this,"Frånkopplad")
        Health.reconnect(this)
    }
    override fun onDestroy() {
        unregisterReceiver(changes)
        if(Health.online) Health.record(this,"Tjänsten stoppades")
        timer.removeCallbacks(autoCheck)
        current=null
        Health.online=false
        heartbeat()
        cleaner.shutdown()
        super.onDestroy()
    }
    companion object {
        @Volatile var current:Listener?=null
            private set
    }
    fun scan() {
        val ctx=applicationContext
        val active=runCatching { activeNotifications }.getOrNull()
        if(active==null) {
            config.edit().putString("scan","Kunde inte läsa notisfältet").apply()
            Health.record(ctx,"Läsfel i notisfältet")
            return
        }
        val candidates=active.sortedBy { it.postTime }.mapNotNull { n ->
            runCatching { extract(n,true) }.getOrNull()
        }
        config.edit().putString("scan","Läser notisfältet…").apply()
        config.edit().putInt("activeCount",candidates.size).apply()
        disk.execute {
            var added=0
            var errors=0
            runCatching {
                Store(ctx).use { store ->
                    val db=store.writableDatabase
                    db.beginTransaction()
                    try {
                        for(item in candidates) {
                            try {
                                if(save(db,item,true)) added++
                            } catch(e:Exception) { errors++ }
                        }
                        db.setTransactionSuccessful()
                    } finally { db.endTransaction() }
                }
            }.onFailure { added=0; errors++ }
            val result="Återlästa: $added av ${candidates.size} · fel: $errors"
            config.edit().putString("scan",result).apply()
            Health.record(ctx,result)
            if(added>0) {
                config.edit().putString("last",Health.time()+" · återläst").apply()
                Health.revision++
                ctx.scheduleSync()
            }
            if(current==this) clean(false)
        }
    }

    private fun extract(n:StatusBarNotification,recovery:Boolean):JSONObject? {
        val pkg=n.packageName
        val test=pkg==packageName && n.notification.channelId=="local_test"
        if(test && recovery) return null
        if(!test && !config.getBoolean("app.$pkg",false)) return null
        val a=n.notification
        if((a.flags and Notification.FLAG_GROUP_SUMMARY)!=0) return null
        val title=a.extras.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty()
        val body=(a.extras.getCharSequence(Notification.EXTRA_BIG_TEXT)
            ?: a.extras.getCharSequence(Notification.EXTRA_TEXT))?.toString().orEmpty()
        if(title.isBlank() && body.isBlank()) return null
        return JSONObject().put("id",UUID.randomUUID().toString()).put("package",pkg)
            .put("title",title.take(1000)).put("body",body.take(8000)).put("received",n.postTime)
    }
    private val cleaner=Executors.newSingleThreadExecutor()
    private val cleaning=java.util.concurrent.atomic.AtomicBoolean()
    private val timer=android.os.Handler(android.os.Looper.getMainLooper())
    private val autoCheck=object:Runnable {
        private var ticks=0
        override fun run() {
            if(++ticks%2==0 && current==this@Listener) heartbeat()
            if(current!=this@Listener) return
            clean(false)
            timer.postDelayed(this,60000)
        }
    }
    fun clean(manual:Boolean) {
        val delay=config.getInt("delay",-1)
        if(!manual && delay<0) return
        if(!cleaning.compareAndSet(false,true)) return
        cleaner.execute {
            try {
                val candidates=activeNotifications ?: return@execute
                var requested=0
                Store(applicationContext).use { store ->
                    val db=store.readableDatabase
                    for(n in candidates) {
                        if(current!=this || (!manual && config.getInt("delay",-1)!=delay)) break
                        if(!n.isClearable || n.isOngoing || n.packageName==packageName) continue
                        val item=extract(n,true) ?: continue
                        val saved=storedAt(db,item) ?: continue
                        if(!manual && System.currentTimeMillis()-saved<delay*60000L) continue
                        val fresh=activeNotificationsFor(n.key) ?: continue
                        if(!fresh.isClearable || fresh.isOngoing || fresh.postTime!=n.postTime) continue
                        val check=extract(fresh,true) ?: continue
                        if(!matches(item,check) || current!=this) continue
                        cancelNotification(fresh.key)
                        requested++
                    }
                }
                val remaining=activeNotifications?.count { extract(it,true)!=null } ?: -1
                val prefs=config.edit().putInt("activeCount",remaining)
                if(manual || requested>0) {
                    val label=if(manual) "Manuell" else "Automatisk"
                    prefs.putString("lastClean","$label · begärt rensning av $requested")
                    if(!manual) prefs.putInt("cleanTotal",config.getInt("cleanTotal",0)+requested)
                }
                prefs.apply()
            } catch(_:Exception) {
                Health.record(this,"Rensning avbruten")
            } finally { cleaning.set(false) }
        }
    }
    private fun activeNotificationsFor(key:String):StatusBarNotification? =
        getActiveNotifications(arrayOf(key))?.singleOrNull { it.key==key }

    private fun matches(a:JSONObject,b:JSONObject)=
        a.getString("package")==b.getString("package") &&
        a.getLong("received")==b.getLong("received") &&
        a.getString("title")==b.getString("title") && a.getString("body")==b.getString("body")

    private fun storedAt(db:SQLiteDatabase,data:JSONObject):Long? {
        db.rawQuery("SELECT payload,created FROM queue WHERE source=? AND (posted=? OR posted IS NULL)",
            arrayOf(data.getString("package"),data.getLong("received").toString())).use { rows ->
            while(rows.moveToNext()) {
                if(matches(JSONObject(rows.getString(0)),data)) return rows.getLong(1)
            }
        }
        return null
    }
    private fun save(db:SQLiteDatabase,data:JSONObject,recovery:Boolean,observed:Long=System.currentTimeMillis()):Boolean {
        val pkg=data.getString("package")
        val stamp=data.getLong("received")
        if(storedAt(db,data)!=null) return false
        db.execSQL("INSERT INTO queue(payload,created,source,sent,posted,recovered,observed) VALUES(?,?,?,?,?,?,?)",
            arrayOf(data.toString(),System.currentTimeMillis(),pkg,if(pkg==packageName) 2 else 0,stamp,if(recovery) 1 else 0,observed))
        return true
    }
    override fun onNotificationPosted(n:StatusBarNotification) {
        val observed=System.currentTimeMillis()
        val item=extract(n,false) ?: return
        val test=n.packageName==packageName
        disk.execute {
            val inserted=Store(applicationContext).use { save(it.writableDatabase,item,false,observed) }
            if(inserted) {
                config.edit().putString("last",Health.time()+(if(test) " · test" else "")).apply()
                Health.revision++
                if(!test) {
                    scheduleSync()
                    if(current==this && config.getInt("delay",-1)==0) clean(false)
                }
            }
        }
    }
}
class Main: Activity() {
    private fun chooseExport() {
        val options=arrayOf("Idag","Senaste 24 timmarna","Senaste 7 dagarna","Hela arkivet","Sedan senaste fullständiga eller löpande export")
        AlertDialog.Builder(this).setTitle("Spara CSV utan testnotiser")
            .setItems(options) { _,choice ->
                val now=System.currentTimeMillis()
                val from=when(choice) {
                    0 -> java.time.LocalDate.now().atStartOfDay(java.time.ZoneId.systemDefault()).toInstant().toEpochMilli()
                    1 -> now-86400000L
                    2 -> now-604800000L
                    3 -> 0L
                    else -> config.getLong("checkpoint",0L)
                }
                config.edit().putLong("from",from).putLong("until",now).putBoolean("advance",choice>=3).apply()
                val stamp=java.time.LocalDateTime.now().format(java.time.format.DateTimeFormatter.ofPattern("yyyyMMdd_HHmmss"))
                startActivityForResult(Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type="text/csv"
                    putExtra(Intent.EXTRA_TITLE,"pushcollector_$stamp.csv")
                },73)
            }.show()
    }

    override fun onActivityResult(request:Int,result:Int,data:Intent?) {
        super.onActivityResult(request,result,data)
        if(request==74 && result==RESULT_OK) {
            data?.data?.let { importSelection(it) }
            return
        }
        if(request!=73 || result!=RESULT_OK) return
        val uri=data?.data ?: return
        val from=config.getLong("from",0L)
        val until=config.getLong("until",0L)
        val advance=config.getBoolean("advance",false)
        disk.execute {
            try {
                var count=0
                val names=mutableMapOf<String,String>()
                checkNotNull(contentResolver.openOutputStream(uri,"wt")).bufferedWriter(Charsets.UTF_8).use { out ->
                    out.write("\uFEFFid,received,package,app,title,body,observed,saved,recovered\r\n")
                    Store(applicationContext).use { store ->
                        store.readableDatabase.rawQuery("SELECT payload,observed,created,recovered FROM queue WHERE sent!=2 AND created>=? AND created<=? ORDER BY created",
                            arrayOf(from.toString(),until.toString())).use { rows ->
                            while(rows.moveToNext()) {
                                val d=JSONObject(rows.getString(0))
                                val pkg=d.getString("package")
                                val name=names.getOrPut(pkg) {
                                    runCatching { packageManager.getApplicationLabel(packageManager.getApplicationInfo(pkg,0)).toString() }.getOrDefault(pkg)
                                }
                                val fields=listOf(d.getString("id"),d.getLong("received").toString(),pkg,name,d.getString("title"),d.getString("body"),rows.getString(1).orEmpty(),rows.getString(2),rows.getString(3))
                                out.write(fields.joinToString(",") { value ->
                                    val safe=if(value.startsWith("'") || value.trimStart().firstOrNull() in listOf('=','+','-','@')) "'"+value else value
                                    val quote=34.toChar().toString()
                                    quote+safe.replace(quote,quote+quote)+quote
                                }+"\r\n")
                                count++
                            }
                        }
                    }
                }
                if(advance) config.edit().putLong("checkpoint",until).apply()
                runOnUiThread {
                    if(!isFinishing && !isDestroyed) AlertDialog.Builder(this).setTitle("$count pushar sparade")
                        .setMessage("Kontrollera innehållet innan du delar. Filer på GitHub blir offentliga.")
                        .setNegativeButton("Klar",null).setPositiveButton("Dela CSV") { _,_ ->
                            val send=Intent(Intent.ACTION_SEND).apply {
                                type="text/csv"
                                putExtra(Intent.EXTRA_STREAM,uri)
                                clipData=ClipData.newRawUri("CSV",uri)
                                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                            }
                            startActivity(Intent.createChooser(send,"Dela CSV"))
                        }.show()
                }
            } catch (_:Exception) {
                runOnUiThread { Toast.makeText(this,"Export misslyckades. Välj en annan plats.",Toast.LENGTH_LONG).show() }
            }
        }
    }
    private fun archive(counts:Boolean) {
        startActivity(Intent(this,Archive::class.java).putExtra("counts",counts))
    }

    private fun testNotification() {
        val manager=getSystemService(NotificationManager::class.java)
        if (!manager.isNotificationListenerAccessGranted(ComponentName(this,Listener::class.java))) {
            Toast.makeText(this,"Ge först Arkiv notisåtkomst",Toast.LENGTH_LONG).show()
            return
        }
        if (android.os.Build.VERSION.SDK_INT>=33 &&
            checkSelfPermission("android.permission.POST_NOTIFICATIONS")!=0) {
            requestPermissions(arrayOf("android.permission.POST_NOTIFICATIONS"),42)
            return
        }
        val channel=NotificationChannel("local_test","Lokala testnotiser",NotificationManager.IMPORTANCE_DEFAULT)
        manager.createNotificationChannel(channel)
        if (!manager.areNotificationsEnabled() || manager.getNotificationChannel(channel.id).importance==0) {
            Toast.makeText(this,"Aktivera appens testnotiser i Inställningar",Toast.LENGTH_LONG).show()
            return
        }
        val testId=config.getInt("testId",100)+1
        config.edit().putInt("testId",testId).apply()
        manager.notify(testId,Notification.Builder(this,channel.id)
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle("Testnotis #$testId")
            .setContentText("Syns detta i arkivet fungerar notislyssnaren.")
            .setAutoCancel(true).build())
        Toast.makeText(this,"Kontrollera testet i Arkiv",Toast.LENGTH_LONG).show()
    }

    override fun onRequestPermissionsResult(code:Int,permissions:Array<out String>,results:IntArray) {
        super.onRequestPermissionsResult(code,permissions,results)
        if (code==42 && results.firstOrNull()==0) testNotification()
        else Toast.makeText(this,"Tillåt notiser för att skicka test",Toast.LENGTH_LONG).show()
    }
    private fun importSelection(uri:android.net.Uri) {
        disk.execute {
            try {
                val found=mutableSetOf<String>()
                checkNotNull(contentResolver.openInputStream(uri)).bufferedReader().use { reader ->
                    require(reader.readLine().removePrefix("\uFEFF").startsWith("id,received,package,app,title,body"))
                    var inside=false
                    val start=Regex("""^"[0-9a-f-]{36}","[0-9]+","([A-Za-z0-9_.]+)",""")
                    reader.forEachLine { line ->
                        if(!inside) start.find(line)?.let { found.add(it.groupValues[1]) }
                        if(line.count { it=='"' }%2!=0) inside=!inside
                    }
                }
                runOnUiThread {
                    if(isDestroyed || isFinishing) return@runOnUiThread
                    val choices=boxes.filterKeys { it in found }
                    if(choices.isEmpty()) Toast.makeText(this,"Inga matchande appar",Toast.LENGTH_LONG).show()
                    else AlertDialog.Builder(this).setTitle("Markera "+choices.size+" appar?")
                        .setMessage(choices.values.joinToString("\n"){ it.text.toString().substringBefore("\n") })
                        .setPositiveButton("Markera"){ _,_-> choices.values.forEach { it.isChecked=true } }
                        .setNegativeButton("Avbryt",null).show()
                }
            } catch(_:Exception) {
                runOnUiThread { Toast.makeText(this,"Välj en CSV-export från PushCollector",Toast.LENGTH_LONG).show() }
            }
        }
    }
    private val boxes=mutableMapOf<String,CheckBox>()
    private lateinit var indicator:TextView
    private lateinit var info: TextView
    private fun refresh() {
        val enabled = getSystemService(NotificationManager::class.java)
            .isNotificationListenerAccessGranted(ComponentName(this,Listener::class.java))
        val connected=enabled && Health.online
        indicator.text=if(connected) "● Lyssnare ansluten" else "● Lyssnare frånkopplad"
        indicator.setTextColor(if(connected) 0xff99e680.toInt() else 0xffff9696.toInt())
        if(enabled && !connected) Health.reconnect(this)
        Store(this).use { store ->
            store.readableDatabase.rawQuery("SELECT count(*),sum(sent=0) FROM queue WHERE sent!=2",null).use {
                it.moveToFirst()
                info.text = "Aktiva vid kontroll: "+config.getInt("activeCount",-1).let { if(it<0) "–" else it.toString() }+
                    "\nAutomatiska rensningsbegäranden: "+config.getInt("cleanTotal",0)+"\n"+
                    config.getString("lastClean","")+"\n"+config.getString("scan","")+"\nSenaste bakgrundskontroll: "+config.getString("check","–")+"\nSenast sparad: "+config.getString("last","–")+"\nNotisåtkomst "+(if(enabled) "beviljad" else "saknas")+
                    "\nStrömläge · "+config.getString("powerLabel","–")+
                    "\nSenast bekräftade uppladdning · "+config.getString("lastUpload","–")+
                    "\nSenast bekräftade livstecken · "+config.getString("heartbeat","–")+
                    "\nLokalt: "+it.getInt(0)+"   I kö: "+it.getInt(1)+"\n"+config.getString("status","")
            }
        }
    }
    private val tick=object:Runnable {
        override fun run() { refresh(); info.postDelayed(this,2500) }
    }
    override fun onResume() { super.onResume(); tick.run() }
    override fun onPause() { info.removeCallbacks(tick); super.onPause() }
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        val box = LinearLayout(this).apply { orientation=LinearLayout.VERTICAL; setPadding(36,72,36,72) }
        setContentView(ScrollView(this).apply { addView(box) })
        fun label(s:String) = TextView(this).apply { text=s; textSize=18f; box.addView(this) }
        fun button(s:String, action:()->Unit) {
            box.addView(Button(this).apply { text=s; setOnClickListener { action() } })
        }
        label("PushCollector Mobil  /  "+BuildConfig.VERSION_NAME).textSize=26f
        indicator=label("")
        info=label("")
        val delays=listOf(-1,0,15,60,360)
        val choices=arrayOf("Aldrig","Direkt efter lagring","Efter 15 minuter","Efter en timme","Efter sex timmar")
        fun setting()="Automatisk rensning · "+choices[delays.indexOf(config.getInt("delay",-1)).coerceAtLeast(0)]
        val settings=Button(this).apply { text=setting() }
        box.addView(settings)
        settings.setOnClickListener {
            AlertDialog.Builder(this).setTitle("Rensa sparade aviseringar från valda appar")
                .setItems(choices) { _,i ->
                    fun applyDelay() {
                        config.edit().putInt("delay",delays[i]).apply()
                        settings.text=setting()
                        Listener.current?.clean(false)
                    }
                    if(i==0) applyDelay() else AlertDialog.Builder(this)
                        .setMessage("Även äldre sparade aviseringar kan försvinna från notisfältet direkt. Arkivet behålls.")
                        .setPositiveButton("Aktivera"){_,_->applyDelay()}
                        .setNegativeButton("Avbryt",null).show()
                }.show()
        }
        button("Rensa nu") {
            AlertDialog.Builder(this).setMessage("Ta bort redan arkiverade aviseringar från valda appar ur notisfältet? Arkivet behålls.")
                .setPositiveButton("Rensa"){_,_->Listener.current?.clean(true)
                    ?: Toast.makeText(this,"Lyssnaren är frånkopplad",Toast.LENGTH_LONG).show()}
                .setNegativeButton("Avbryt",null).show()
        }
        button("Läs in kvarvarande notiser") {
            val listener=Listener.current
            if(listener!=null) listener.scan()
            else {
                Health.reconnect(this)
                Toast.makeText(this,"Väntar på anslutning",Toast.LENGTH_LONG).show()
            }
        }
        button("Arkiv · senaste pushar") { archive(false) }
        button("Exportera CSV") { chooseExport() }
        button("Antal per app") { archive(true) }
        button("Skicka testnotis") { testNotification() }
        button("Ge notisåtkomst") { startActivity(Intent("android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS")) }
        button("Anslutningslogg") {
            AlertDialog.Builder(this).setTitle("Senaste 30 händelser")
                .setMessage(config.getString("history","Inga händelser")).setPositiveButton("OK",null).show()
        }
        button("Hämta senaste version") {
            startActivity(Intent(Intent.ACTION_VIEW,android.net.Uri.parse("https://github.com/wglitch/pushcollector/releases/latest/download/PushCollector.apk")))
        }
        button("Markera appar från CSV") {
            startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                type="*/*"; addCategory(Intent.CATEGORY_OPENABLE)
            },74)
        }
        label("Lämna tomt för lokal insamling. Vid anslutning skickas även tidigare köade pushar.")
        val url=EditText(this).apply { hint="https://server"; setText(config.getString("url","")); box.addView(this) }
        val key=EditText(this).apply { hint="Skrivnyckel"; inputType=129; setText(config.getString("token","")); box.addView(this) }
        val result=label(config.getString("status","").orEmpty())
        fun submit(test:Boolean) {
            val address=url.text.toString().trim().trimEnd('/')
            val token=key.text.toString().trim()
            val uri=android.net.Uri.parse(address)
            if((test || address.isNotEmpty()) && (uri.scheme!="https" || uri.host.isNullOrEmpty() || uri.userInfo!=null || uri.query!=null || uri.fragment!=null || !uri.path.isNullOrEmpty())) {
                url.error="Ange https:// och servernamnet utan /api"
                return
            }
            if(address.isNotEmpty() && (token.isEmpty() || token.any { it !in '!'..'~' })) {
                key.error="Ange PC_WRITE utan mellanslag eller specialbokstäver"
                return
            }
            if(test) {
                result.text="Testar anslutningen…"
                network.execute {
                    val message=try {
                        check(post(address,token,"test","{}").getString("status")=="OK")
                        "Anslutning OK · skrivnyckel godkänd · inga pushar skickades av testet"
                    } catch(e:Exception) { problem(e) }
                    runOnUiThread { result.text=message }
                }
                return
            }
            val message=if(address.isEmpty()) "Lokalt läge" else "Sparat · synkar…"
            config.edit().putString("url",address).putString("token",if(address.isEmpty()) "" else token)
                .putString("status",message).apply()
            result.text=message
            refresh()
            if(address.isNotEmpty()) heartbeat()
            if(address.isNotEmpty()) sync({ msg -> runOnUiThread { result.text=msg } }) { runOnUiThread { refresh() } }
        }
        button("Testa anslutning") { submit(true) }
        button("Spara och synka") { submit(false) }
        label("Samla endast från valda appar")
        packageManager.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER),0)
            .distinctBy { it.activityInfo.packageName }.sortedBy { it.loadLabel(packageManager).toString() }
            .forEach { app ->
                val pkg=app.activityInfo.packageName
                if(pkg!=packageName) box.addView(CheckBox(this).apply {
                    text=app.loadLabel(packageManager).toString()+"\n"+pkg
                    boxes[pkg]=this
                    isChecked=config.getBoolean("app.$pkg",false)
                    setOnCheckedChangeListener { _,v -> config.edit().putBoolean("app.$pkg",v).apply() }
                })
            }
        getSystemService(JobScheduler::class.java).schedule(JobInfo.Builder(1,ComponentName(this,Retry::class.java))
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPersisted(true).setPeriodic(900000L).build())
    }
}

class Archive: Activity() {
    private val names=mutableMapOf<String,String>()
    private lateinit var list: ListView
    private lateinit var titleView: TextView
    private var page=0
    private val counts by lazy { intent.getBooleanExtra("counts",false) }
    private val source by lazy { intent.getStringExtra("source") }
    private val date=java.text.SimpleDateFormat("yyyy-MM-dd HH:mm:ss",java.util.Locale.getDefault())

    override fun onCreate(state:Bundle?) {
        super.onCreate(state)
        val box=LinearLayout(this).apply {
            orientation=LinearLayout.VERTICAL
            setPadding(32,80,32,64)
        }
        titleView=TextView(this).apply { textSize=21f }
        box.addView(titleView)
        val controls=LinearLayout(this)
        fun action(name:String,block:()->Unit) {
            controls.addView(Button(this).apply { text=name; setOnClickListener { block() } },
                LinearLayout.LayoutParams(0,-2,1f))
        }
        action("Tillbaka") { finish() }
        action("Uppdatera") { page=0; reload() }
        box.addView(controls)
        list=ListView(this)
        box.addView(list,LinearLayout.LayoutParams(-1,0,1f))
        setContentView(box)
        packageManager.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER),0)
            .forEach { names[it.activityInfo.packageName]=it.loadLabel(packageManager).toString() }
        names[packageName]="Lokalt test"
    }
    private var seen=-1L
    private val watch=object:Runnable {
        override fun run() {
            if(seen!=Health.revision && page==0 && !list.canScrollVertically(-1)) {
                seen=Health.revision
                reload()
            }
            list.postDelayed(this,1500)
        }
    }
    override fun onResume() { super.onResume(); seen=Health.revision; reload(); list.postDelayed(watch,1500) }
    override fun onPause() { list.removeCallbacks(watch); super.onPause() }

    private fun reload() {
        val rows=mutableListOf<String>()
        val keys=mutableListOf<String>()
        titleView.text=if(counts) "Lokalt antal · välj app" else source?.let { names[it] ?: it } ?: "Senaste pushar"
        Store(this).use { store ->
            val db=store.readableDatabase
            if(counts) {
                val totals=mutableMapOf<String,Int>()
                names.keys.filter { it!=packageName && config.getBoolean("app.$it",false) }
                    .forEach { totals[it]=0 }
                db.rawQuery("SELECT source,count(*) FROM queue WHERE sent!=2 GROUP BY source",null).use {
                    while(it.moveToNext()) totals[it.getString(0)]=it.getInt(1)
                }
                totals.entries.sortedByDescending { it.value }.forEach { (pkg,n) ->
                    keys.add(pkg)
                    rows.add((names[pkg] ?: pkg)+"   ·   "+n)
                }
            } else {
                val filter=if(source==null) "" else "WHERE source=?"
                val args=source?.let { arrayOf(it) }
                db.rawQuery("SELECT payload,sent,recovered FROM queue $filter ORDER BY created DESC,rowid DESC LIMIT 51 OFFSET "+page*50,args).use {
                    if(page>0) rows.add("← Nyare")
                    var i=0
                    while(it.moveToNext()) {
                        if(i++==50) { rows.add("Äldre →"); break }
                        val d=JSONObject(it.getString(0))
                        val pkg=d.getString("package")
                        val status=if(it.getInt(2)==1) "Återläst" else when(it.getInt(1)){ 0->"I kö"; 1->"Skickad"; else->"Endast lokalt" }
                        rows.add((names[pkg] ?: pkg)+" · "+status+"\n"+
                            date.format(java.util.Date(d.getLong("received")))+"\n\n"+
                            (d.getString("title")+"\n"+d.getString("body")).trim())
                    }
                }
            }
        }
        if(rows.isEmpty()) rows.add(if(counts) "Välj appar på startsidan" else "Inga notiser här ännu")
        list.adapter=object:ArrayAdapter<String>(this,android.R.layout.simple_list_item_1,rows) {
            override fun getView(position:Int,convertView:android.view.View?,parent:android.view.ViewGroup):android.view.View {
                return TextView(context).apply {
                    text=rows[position]
                    textSize=16f
                    setPadding(14,32,14,32)
                }
            }
        }
        list.setOnItemClickListener { _,_,i,_ ->
            if(counts && i<keys.size) startActivity(Intent(this,Archive::class.java).putExtra("source",keys[i]))
            else if(rows[i]=="Äldre →") { page++; reload() }
            else if(rows[i]=="← Nyare") { page--; reload() }
        }
    }
}
