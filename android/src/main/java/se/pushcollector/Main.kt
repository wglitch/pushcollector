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
        db.execSQL("CREATE TABLE queue(payload TEXT, sent INTEGER DEFAULT 0, created INTEGER)")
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
        if (!config.getBoolean("app.$pkg",false)) return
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
                it.writableDatabase.execSQL("INSERT INTO queue(payload,created) VALUES(?,?)",arrayOf(data.toString(),System.currentTimeMillis()))
            }
            sync()
        }
    }
}
class Main: Activity() {
    private lateinit var info: TextView
    private fun refresh() {
        val enabled = getSystemService(NotificationManager::class.java)
            .isNotificationListenerAccessGranted(ComponentName(this,Listener::class.java))
        Store(this).use { store ->
            store.readableDatabase.rawQuery("SELECT count(*),sum(sent=0) FROM queue",null).use {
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
        label("PushCollector  /  0.1").textSize=26f
        info=label("")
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
