# PushCollector API

Cloudflare Workers Builds kör `npx wrangler deploy` från repots rot på main. D1 kopplas som DB i wrangler.jsonc.

Lägg PC_READ och PC_WRITE som två olika hemligheter i Worker-inställningarna. Använd minst 20 slumpade synliga ASCII-tecken utan blanksteg, helst 32 eller fler. Spara aldrig värdena i Git.

Öppna Worker-adressen med HTTPS efter publicering. Ett fungerande anrop till / ger `{"status":"OK","database":"OK"}`. Det verifierar konfiguration och läsning från pushes. Kontrollera skrivning separat från telefonen. Ange endast basadressen och PC_WRITE i Mobil. Även tidigare köade pushar skickas vid synk.
