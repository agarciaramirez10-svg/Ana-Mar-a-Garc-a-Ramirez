# Insieme

L'app di casa per noi due: **bacheca**, **spesa**, **cene**, **riparazioni** e **soldi**, condivisi tra i nostri iPhone.

È una web app installabile: si apre da Safari e con *Condividi → Aggiungi alla schermata Home* diventa un'icona come le altre app, a schermo intero e utilizzabile anche senza connessione.

## Stato

| Sezione | Stato |
|---|---|
| ☀️ Oggi | ✅ Bacheca di casa: messaggi per oggi, per un altro giorno o fissati, con "visto"; cena di stasera; scorciatoia per Google Calendar |
| 🛒 Spesa | ✅ Lista per reparto, quantità ("2 latte"), note, prodotti abituali, suggerimenti, "nel carrello", invio della lista |
| 🍽️ Cene | ✅ Menu della settimana (nella scheda Spesa), con ingredienti che vanno nella lista in un tocco |
| 🏠 Casa | ✅ Riparazioni per stanza, con cose da fare e cose da comprare (che vanno nella spesa in un tocco); stanze modificabili |
| 💶 Soldi | In arrivo: entrate, uscite, bilancio, esportazione Excel e copie di sicurezza |

## Come funziona la condivisione

- Senza configurazione l'app salva tutto **solo sul telefono**.
- Collegando un progetto gratuito di [Supabase](https://supabase.com) i due telefoni vedono la **stessa lista in tempo reale**. Ognuno entra con il proprio account e i due account fanno parte della stessa "casa".
- Le modifiche fatte senza rete partono da sole appena la rete torna.

### Attivare la condivisione (circa 10 minuti, una volta sola)

1. Crea un account su <https://supabase.com> e poi un **New project** (piano Free). Scegli una regione europea, ad esempio Frankfurt.
2. Nel progetto apri **SQL Editor → New query**, incolla tutto il contenuto di [`supabase/schema.sql`](supabase/schema.sql) e premi **Run**.
3. In **Authentication → Sign In / Providers → Email** disattiva **Confirm email**, così non serve confermare l'email per entrare. Se preferisci lasciarla attiva, l'app ti dirà di controllare la posta.
4. In **Project Settings → API** copia **Project URL** e la chiave **anon public**, e incollale in [`js/config.js`](js/config.js).
5. Pubblica la nuova versione (vedi sotto). Nell'app tocca l'icona 👤 in alto a destra, crea l'account e poi **Crea la casa**. Comparirà un codice di 6 caratteri.
6. Sull'altro iPhone: apri l'app, crea l'account, scegli **Hai un codice?** e inserisci il codice.

## Metterla online

L'app è fatta solo di file statici (HTML, CSS, JavaScript): basta un qualsiasi hosting gratuito con HTTPS.

- **GitHub Pages**: *Settings → Pages → Deploy from a branch*, cartella `/ (root)`. Sui piani gratuiti funziona solo se il repository è pubblico. Il codice non contiene password: la chiave "anon" di Supabase è fatta apposta per stare nell'app, perché i dati sono protetti dalle regole del database.
- **Netlify** o **Cloudflare Pages**: collega il repository, senza comando di build e con cartella di pubblicazione `/`.

Dopo ogni aggiornamento dei file conviene cambiare `VERSION` in `sw.js`, così i telefoni scaricano subito la nuova versione.

## Provarla sul computer

```bash
python3 -m http.server 8000
# poi apri http://localhost:8000
```

## Struttura

```
index.html            pagina principale
css/app.css           grafica (tema chiaro e scuro)
js/app.js             schede e avvio
js/oggi.js            sezione Oggi (bacheca e cena di stasera)
js/spesa.js           sezione Spesa
js/menu.js            cene della settimana
js/casa.js            stanze e riparazioni
js/dates.js           date in italiano
js/categories.js      reparti e riconoscimento automatico ("latte" → Latticini)
js/store.js           salvataggio sul telefono
js/sync.js            sincronizzazione con Supabase
js/settings.js        account e casa condivisa
js/config.js          indirizzo e chiave di Supabase
sw.js                 funzionamento offline
supabase/schema.sql   tabelle e regole di sicurezza del database
```
