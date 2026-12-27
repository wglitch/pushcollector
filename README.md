# PushCollector 0.2

**PushCollector Arkiv** installeras separat från 0.1 för att skydda tidigare data vid byte av testsignatur. Välj appar och ge notisåtkomst igen. Tidigare poster finns bara i gamla appen. Stäng av gamla appens notisåtkomst efter test för att undvika dubbelinsamling.

Öppna Arkiv för senaste notiser, 50 åt gången. Uppdatera hämtar senaste sidan. Antal per app visar alla lokalt sparade nyhetsnotiser inklusive köade poster. Tryck på ett namn för att läsa just den appens pushar. Skicka testnotis kräver tillstånd att visa notiser. Testet sparas bara om lyssnaren ser det, märks Lokalt test och utesluts från kö, statistik och server. Testposter ligger kvar lokalt.

Pilot för redaktionell bevakning av Android-notiser. [Fristående demo](index.html) med fiktiva händelser och regioner. Ladda ned och öppna filen i webbläsaren. Riktiga data visas separat på serverns startsida, utan automatisk gruppering.

## Starta på telefonen

1. Öppna [Actions](https://github.com/wglitch/pushcollector/actions/workflows/build.yml) inloggad, välj en lyckad körning och hämta PushCollector-test under Artifacts. Packa upp och installera APK-filen på en dedikerad testtelefon med Android 8 eller senare. Tillåt vid behov installation från filhanteraren för detta tillfälle.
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
