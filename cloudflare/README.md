# PushCollector API

Cloudflare Workers Builds kör `npx wrangler deploy` från repots rot på main. D1 kopplas som DB i wrangler.jsonc.

Lägg PC_READ och PC_WRITE som två olika hemligheter i Worker-inställningarna. Använd minst 20 slumpade synliga ASCII-tecken utan blanksteg, helst 32 eller fler. Spara aldrig värdena i Git.

Öppna Worker-adressen med HTTPS efter publicering. Ett fungerande anrop till / ger `{"status":"OK","database":"OK"}`. Det verifierar konfiguration och läsning från pushes. Kontrollera skrivning separat från telefonen. Ange endast basadressen och PC_WRITE i Mobil. Även tidigare köade pushar skickas vid synk.

## Live på GitHub Pages

Välj Anslut live och ange värdet för PC_READ. Kontrollera att sidan är https://wglitch.github.io/pushcollector/ innan du anger nyckeln. Nyckeln och liveposterna hålls i flikens minne. Koppla från efter användning på en delad dator.

Live startar med de 100 senaste uppladdningarna. Webbläsaren hämtar därefter nya poster med sekvensnummer var tionde sekund när fliken visas. Kombinerat visar också arkivfilerna. Vid samma ID prioriteras den lokala exporten, sedan det gemensamma arkivet, eftersom Mobil 0.6 skickar färre tidsfält över nätet än i CSV. Liveindikatorn gäller API-kontakt och säger inget om telefonens status.
