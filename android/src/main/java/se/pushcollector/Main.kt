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

private class Store(c: Context): SQLiteOpenHelper(c, "collector.db", null, 1) {
    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("CREATE TABLE queue(payload TEXT, sent INTEGER DEFAULT 0, created INTEGER, source TEXT)")
    }
    override fun onUpgrade(db: SQLiteDatabase, old: Int, new: Int) {}
}
private fun Context.sync(done: () -> Unit = {}) {
    val c = applicationContext
    network.execute {
        try {
            val url = c.config.getString("url","").orEmpty()
            val token = c.config.getString("token","").orEmpty()
            if (url.isBlank() || token.isBlank()) return@execute
            Store(c).use { store ->
                val db = store.writableDatabase
                db.delete("queue","sent=1 AND created<?", arrayOf((System.currentTimeMillis()-604800000L).toString()))
                while (url == c.config.getString("url","")) {
                    val row = db.rawQuery("SELECT rowid,payload FROM queue WHERE sent=0 ORDER BY rowid LIMIT 1",null).use {
                        if (it.moveToFirst()) it.getLong(0) to it.getString(1) else null
                    } ?: break
                    val conn = URL("$url/api/pushes").openConnection() as HttpsURLConnection
                    try {
                        conn.instanceFollowRedirects = false
                        conn.connectTimeout = 8000
                        conn.readTimeout = 8000
                        conn.requestMethod = "POST"
                        conn.doOutput = true
                        conn.setRequestProperty("Authorization","Bearer $token")
                        conn.setRequestProperty("Content-Type","application/json")
                        conn.outputStream.use { it.write(row.second.toByteArray()) }
                        check(conn.responseCode == 201)
                        check(JSONObject(conn.inputStream.bufferedReader().use { it.readText() }).getString("id") == JSONObject(row.second).getString("id"))
                        db.execSQL("UPDATE queue SET sent=1 WHERE rowid=?",arrayOf(row.first))
                    } finally { conn.disconnect() }
                }
            }
        } catch (_: Exception) {
            c.config.edit().putString("status","Överföringsfel. Kontrollera nät, adress och nyckel.").apply()
            return@execute
        } finally { done() }
        c.config.edit().putString("status","Kön är skickad").apply()
    }
}
class Retry: JobService() {
    override fun onStartJob(p: JobParameters): Boolean {
        sync { jobFinished(p,false) }
        return true
    }
    override fun onStopJob(p: JobParameters) = true
}
class Listener: NotificationListenerService() {
    override fun onNotificationPosted(n: StatusBarNotification) {
        val pkg = n.packageName
        val test = pkg == packageName && n.notification.channelId == "local_test"
        if (!test && !config.getBoolean("app.$pkg",false)) return
        val a = n.notification
        if ((a.flags and Notification.FLAG_GROUP_SUMMARY) != 0) return
        val title = a.extras.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty()
        val body = (a.extras.getCharSequence(Notification.EXTRA_BIG_TEXT)
            ?: a.extras.getCharSequence(Notification.EXTRA_TEXT))?.toString().orEmpty()
        if (title.isBlank() && body.isBlank()) return
        val data = JSONObject().put("id",UUID.randomUUID().toString()).put("package",pkg)
            .put("title",title.take(1000)).put("body",body.take(8000)).put("received",n.postTime)
        disk.execute {
            Store(applicationContext).use {
                it.writableDatabase.execSQL("INSERT INTO queue(payload,created,source,sent) VALUES(?,?,?,?)",arrayOf(data.toString(),System.currentTimeMillis(),pkg,if(test) 2 else 0))
            }
            if (!test) sync()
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
                    out.write("\uFEFFid,received,package,app,title,body\r\n")
                    Store(applicationContext).use { store ->
                        store.readableDatabase.rawQuery("SELECT payload FROM queue WHERE sent!=2 AND created>=? AND created<=? ORDER BY created",
                            arrayOf(from.toString(),until.toString())).use { rows ->
                            while(rows.moveToNext()) {
                                val d=JSONObject(rows.getString(0))
                                val pkg=d.getString("package")
                                val name=names.getOrPut(pkg) {
                                    runCatching { packageManager.getApplicationLabel(packageManager.getApplicationInfo(pkg,0)).toString() }.getOrDefault(pkg)
                                }
                                val fields=listOf(d.getString("id"),d.getLong("received").toString(),pkg,name,d.getString("title"),d.getString("body"))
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
        manager.notify(42,Notification.Builder(this,channel.id)
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle("Testnotis")
            .setContentText("Syns detta i arkivet fungerar notislyssnaren.")
            .setAutoCancel(true).build())
        Toast.makeText(this,"Kontrollera testet i Arkiv",Toast.LENGTH_LONG).show()
    }

    override fun onRequestPermissionsResult(code:Int,permissions:Array<out String>,results:IntArray) {
        super.onRequestPermissionsResult(code,permissions,results)
        if (code==42 && results.firstOrNull()==0) testNotification()
        else Toast.makeText(this,"Tillåt notiser för att skicka test",Toast.LENGTH_LONG).show()
    }
    private lateinit var info: TextView
    private fun refresh() {
        val enabled = getSystemService(NotificationManager::class.java)
            .isNotificationListenerAccessGranted(ComponentName(this,Listener::class.java))
        Store(this).use { store ->
            store.readableDatabase.rawQuery("SELECT count(*),sum(sent=0) FROM queue WHERE sent!=2",null).use {
                it.moveToFirst()
                info.text = "Notisåtkomst "+(if(enabled) "beviljad" else "saknas")+
                    "\nLokalt: "+it.getInt(0)+"   I kö: "+it.getInt(1)+"\n"+config.getString("status","")
            }
        }
    }
    override fun onResume() { super.onResume(); refresh() }
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        val box = LinearLayout(this).apply { orientation=LinearLayout.VERTICAL; setPadding(36,72,36,72) }
        setContentView(ScrollView(this).apply { addView(box) })
        fun label(s:String) = TextView(this).apply { text=s; textSize=18f; box.addView(this) }
        fun button(s:String, action:()->Unit) {
            box.addView(Button(this).apply { text=s; setOnClickListener { action() } })
        }
        label("PushCollector CSV  /  0.3").textSize=26f
        info=label("")
        button("Arkiv · senaste pushar") { archive(false) }
        button("Exportera CSV") { chooseExport() }
        button("Antal per app") { archive(true) }
        button("Skicka testnotis") { testNotification() }
        button("Ge notisåtkomst") { startActivity(Intent("android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS")) }
        button("Uppdatera status") { refresh() }
        label("Lämna tomt för lokal insamling. Vid anslutning skickas även tidigare köade pushar.")
        val url=EditText(this).apply { hint="https://server"; setText(config.getString("url","")); box.addView(this) }
        val key=EditText(this).apply { hint="Skrivnyckel"; inputType=129; setText(config.getString("token","")); box.addView(this) }
        button("Spara och synka") {
            val address=url.text.toString().trim().trimEnd('/')
            val token=key.text.toString().trim()
            if (address.isNotEmpty() && (!address.startsWith("https://") || token.isBlank())) {
                url.error="HTTPS och nyckel krävs"
            } else {
                config.edit().putString("url",address).putString("token",if(address.isEmpty()) "" else token)
                    .putString("status",if(address.isEmpty()) "Lokalt läge" else "Synkar").apply()
                refresh()
                sync { runOnUiThread { refresh() } }
            }
        }
        label("Samla endast från valda appar")
        packageManager.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER),0)
            .distinctBy { it.activityInfo.packageName }.sortedBy { it.loadLabel(packageManager).toString() }
            .forEach { app ->
                val pkg=app.activityInfo.packageName
                if(pkg!=packageName) box.addView(CheckBox(this).apply {
                    text=app.loadLabel(packageManager).toString()+"\n"+pkg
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
    override fun onResume() { super.onResume(); reload() }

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
                db.rawQuery("SELECT payload,sent FROM queue $filter ORDER BY created DESC,rowid DESC LIMIT 51 OFFSET "+page*50,args).use {
                    if(page>0) rows.add("← Nyare")
                    var i=0
                    while(it.moveToNext()) {
                        if(i++==50) { rows.add("Äldre →"); break }
                        val d=JSONObject(it.getString(0))
                        val pkg=d.getString("package")
                        val status=when(it.getInt(1)){ 0->"I kö"; 1->"Skickad"; else->"Endast lokalt" }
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
