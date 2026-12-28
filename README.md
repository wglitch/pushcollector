# PushCollector Mobil 0.6

Uppdatera via Hämta senaste version i Mobil. Behåll appen installerad. Exportera hela arkivet före första rensningen.

## Rensning

Automatisk rensning är avstängd från början. Välj Direkt, 15 minuter, en timme eller sex timmar efter lokal lagring. Appen kontrollerar när tjänsten körs och efter återläsning. Android kan skjuta upp kontrollerna. Rensa nu gäller även nyligen lagrade poster. Arkivet påverkas inte.

Rensning gäller avvisbara notiser från valda appar. Gruppsammanfattningar, test och pågående notiser hoppas över. Före begäran jämförs källa, Androidtid, rubrik och text med databasen och den aktiva notisen kontrolleras på nytt. Android kan ändå byta innehåll mellan kontroll och rensning. Räknaren visar begäranden, inte bekräftade borttagningar.

## Tidsanalys

CSV har tre nya fält efter body. observed är när PushCollector observerade posten, saved är lokal lagringstid och recovered är 1 för återlästa poster. Äldre rader som exporteras igen kan sakna observed. Klockslag i CSV är Unix-millisekunder. En ny full export ger återläsningsstatus även för äldre poster i Mobil 0.5. Importera den lokalt för att komplettera äldre gemensamma data.

På webben markeras minst fem olika appar samma minut och minst 60 sekunders väntan mellan Androids postTime och lyssnaren för direkt mottagna notiser. Det säger inget säkert om redaktionens utskickstid.


[Hämta senaste signerade APK](https://github.com/wglitch/pushcollector/releases/latest/download/PushCollector.apk). På telefonen finns samma länk under **Hämta senaste version**. När en ny version publiceras öppnar du filen och väljer Uppdatera. Behåll appen installerad.

### Engångsbyte från CSV 0.3

Exportera hela arkivet från CSV. Installera Mobil bredvid CSV och tryck på Markera appar från CSV. Välj exporten och granska listan. Endast appar med sparade pushar identifieras. Markera övriga manuellt. Text och historik flyttas inte, behåll filen för webbarkivet. Ge Mobil notisåtkomst och skicka testnotiser. När insamlingen fungerar, stäng av CSV:s notisåtkomst. Undvik att samla dubbelt.

Grön status visar att Android anslutit lyssnaren. Den garanterar inte att varje notis når fram. Appen begär återanslutning efter frånkoppling, på startsidan och vid periodiska synkjobb. Arkivet uppdateras när du är högst upp. Händelseloggen lagrar 30 tjänstehändelser. Android kan stoppa hela processen utan att meddela appen.

### Publicera nästa Android-version

Behåll applicationId se.pushcollector.mobile. Höj versionCode och versionName. Hämta unsigned-android från ett verifierat Actions-bygge av rätt commit och jämför APK-filens SHA-256 med byggloggen. Kör sign-release.sh med Android SDK apksigner på PATH och PC_KEYS satt till den skyddade katalogen. Skriptet verifierar signaturen och certifikatets fingeravtryck. Publicera PushCollector.apk med exakt detta namn på en ny senaste GitHub Release. Behåll säkerhetskopior av nyckel och lösenord separat. Lägg dem aldrig i repot.

## CSV och webbarkiv

1. Välj Exportera CSV och tidsintervall. Idag följer mobilens tidszon. Urvalet avser lokal insamlingstid. Hel och löpande export flyttar startpunkten för nästa löpande export efter sparning. Gränsposter kan återkomma och rensas per ID. Testnotiser ingår aldrig. Exportera regelbundet. Vid serversynk kan skickade poster gallras efter sju dagar.
2. Öppna [webbarkivet](https://wglitch.github.io/pushcollector/) när Pages är aktivt. Importera en eller flera filer. De sparas i IndexedDB i aktuell webbläsarprofil. Behåll egna säkerhetskopior. Senast importerad post med samma ID vinner lokalt. Kombinerat prioriterar lokala poster framför gemensamma. Olika telefoner kan skapa olika ID för samma nyhet.
3. För delning, granska rättigheter och innehåll först. **CSV i shared/ blir offentlig och ligger kvar i Git-historiken.** Använd Add file → Upload files i shared/ på main. Varje push bygger om sidan. Vid överlappande gemensamma filer vinner sista raden i alfabetisk filordning. Använd datum i filnamn. Importera CSV på själva webbsidan skickar inget till GitHub. Notera att GitHub Pages-projekt på samma värd delar webbläsarlagring. Använd en separat betrodd domän för känsligt material.

Aktivera Settings → Pages → Source → GitHub Actions och starta vid behov Actions → Webbarkiv → Run workflow. Bygget validerar CSV och genererar site/archive.json och site/manifest.json. Lokalt eller på intern server kör du Node 22+ med `node build.mjs` och testar med `python3 -m http.server 8000 --bind 127.0.0.1 -d site`. Endast site/ behöver publiceras. Inga npm-paket. Demo ligger separat i demo.html. Händelsegruppering finns endast i demon.

CSV är kommaseparerad UTF-8 med kolumnerna id,received,package,app,title,body. Tiden är Unix-millisekunder. Riskabla kalkylbladsfält får en inledande apostrof som tas bort vid import. Undvik att redigera exporten i Excel.

## Frivillig räddning från Arkiv 0.2

Använd endast på din egen testtelefon med debugversionen. Detta kräver en betrodd dator med Android Platform Tools (adb) och Python 3. Aktivera USB-felsökning, anslut med datakabel och godkänn datorn. Tvångsstoppa Arkiv 0.2 när den är inaktiv och kör `python3 export_v02.py`. Skriptet kopierar den lokala databasen och skapar pushcollector-v02.csv i aktuell katalog utan att ändra telefonens data. Appnamn visas som paketnamn. Öppna Arkiv igen om du vill fortsätta samla där, stäng av USB-felsökning och återkalla datorns behörighet. Vid fel, behåll appen installerad.

## Tidigare versioner och valfri synk

**PushCollector Arkiv** installeras separat från 0.1 för att skydda tidigare data vid byte av testsignatur. Välj appar och ge notisåtkomst igen. Tidigare poster finns bara i gamla appen. Stäng av gamla appens notisåtkomst efter test för att undvika dubbelinsamling.

Öppna Arkiv för senaste notiser, 50 åt gången. Uppdatera hämtar senaste sidan. Antal per app visar alla lokalt sparade nyhetsnotiser inklusive köade poster. Tryck på ett namn för att läsa just den appens pushar. Skicka testnotis kräver tillstånd att visa notiser. Testet sparas bara om lyssnaren ser det, märks Lokalt test och utesluts från kö, statistik och server. Testposter ligger kvar lokalt.

Pilot för redaktionell bevakning av Android-notiser. [Fristående demo](demo.html) med fiktiva händelser och regioner. Ladda ned och öppna filen i webbläsaren. Riktiga data visas separat på serverns startsida, utan automatisk gruppering.

## Starta på telefonen

1. Öppna [Actions](https://github.com/wglitch/pushcollector/actions/workflows/build.yml) inloggad, välj en lyckad körning och hämta PushCollector-CSV under Artifacts. Packa upp och installera APK-filen på en dedikerad testtelefon med Android 8 eller senare. Tillåt vid behov installation från filhanteraren för detta tillfälle.
2. Installera nyhetsappar och aktivera deras notiser. Markera bara önskade appar i PushCollector. Ge notisåtkomst via knappen. Android ger bred åtkomst till notiser, appen filtrerar på paketnamn innan texten läses. Vissa telefoner begränsar åtkomsten för sidoladdade appar.
3. Lämna serverfälten tomma. Vänta på en ny push och tryck på Uppdatera status. Kontrollera att antalet i kö ökar. Android kan begränsa bakgrundskörning. Testa även med släckt skärm och efter omstart.
4. Ange senare serverns HTTPS-adress och PC_WRITE. Spara och synka skickar även hela tidigare kön, inklusive redan insamlade notiser från appar som sedan avmarkerats. Kontrollera via läsvyn.

Testbygget är debug-signerat. Olika Actions-körningar kan ge olika signaturer. Töm kön till servern innan du byter version, avinstallation raderar lokala data. Använd en stabil privat signeringsnyckel inför skarp drift. Lokalt bygge kräver JDK 17, Android SDK 35 och Gradle 8.9. Kör `gradle -p android assembleDebug`.

## Intern server

Linux med Python 3.10+ och SQLite i standardbiblioteket. Inga pip-paket. Kör med separat tjänstekonto.

```sh
git clone https://github.com/wglitch/pushcollector.git
cd pushcollector
python3 test_api.py
umask 077
export PC_DATA="$HOME/pushcollector-data"
export PC_WRITE="$(python3 -c 'import secrets; print(secrets.token_hex(32))')"
export PC_READ="$(python3 -c 'import secrets; print(secrets.token_hex(32))')"
python3 server.py
```

Ovan skapar tillfälliga nycklar. För återkommande drift lagrar ni värdena i en skyddad tjänstekonfiguration utanför Git. Läs ut dem i en privat terminal med `printenv PC_WRITE` respektive `printenv PC_READ`. Ge bara skrivnyckeln till telefonen. Appen lagrar den i privata appinställningar.

Servern lyssnar på 127.0.0.1 och PORT (standard 8080). Öppna http://127.0.0.1:8080/ lokalt och ange läsnyckeln. För telefonen krävs en omvänd proxy med HTTPS och ett certifikat som telefonen litar på. Exempel för befintlig Caddy med eget värdnamn och fungerande certifikathantering:

```
push.example.org {
    reverse_proxy 127.0.0.1:8080
}
```

Begränsa till internt nät eller VPN. Skydda proxyloggar och begränsa trafik i proxyn. Publicera aldrig databasen via en statisk webbserver. Använd enbart index.html för eventuell publik demo. Servern är avsedd för intern pilot med en telefon. Inför bredare drift behövs bland annat individuella behörigheter, beslut om gallring och övervakning.

## API och flytt

Skicka Authorization med Bearer följt av rätt nyckel. POST /api/pushes tar JSON med id (UUID), package, title, body och received (Androids postTime i Unix-millisekunder). 201 med samma id bekräftar lagring. Samma id med annat innehåll ger 409. GET /api/pushes ger de 200 senaste posterna. Startsidan hämtar dem var femte sekund.

Mottagningstid kan skilja sig från utskickstid. Uppdaterade notiser kan skapa nya rader. Gruppsammanfattningar hoppas över. Synk försöks vid nya notiser och periodiskt när Android tillåter det. Vid fel på första posten väntar resten av kön. Skickade lokala poster äldre än sju dagar sedan insamling rensas vid nästa anslutna synk. Oskickade och serverlagrade poster saknar automatisk gallring.

Stoppa tjänsten vid flytt, kopiera hela PC_DATA säkert och starta samma kod med rätt miljövariabler på nya servern. Uppdatera adress och nyckel i telefonen. Verifiera med en ny push. GitHub behövs bara för att hämta kod och eventuellt bygga APK.
