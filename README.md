# Insieme

L'app di casa per noi due: **bacheca**, **spesa**, **cene**, **riparazioni** e **soldi**, condivisi tra i nostri iPhone.

È una web app installabile: si apre da Safari e con *Condividi → Aggiungi alla schermata Home* diventa un'icona come le altre app, a schermo intero e utilizzabile anche senza connessione.

## Stato

| Sezione | Stato |
|---|---|
| ☀️ Oggi | ✅ Bacheca di casa: messaggi per oggi, per un altro giorno o fissati, con "visto"; cena di stasera; scorciatoia per Google Calendar |
| 🛒 Spesa | ✅ Lista per reparto, quantità ("2 latte"), note, prodotti abituali, suggerimenti, "nel carrello", invio della lista |
| 🍽️ Cene | ✅ Menu della settimana (nella scheda Spesa), con ingredienti che vanno nella lista in un tocco |
| 🧴 Scorte | ✅ (in Casa) Medicine, igiene e creme con scadenza, stato (c'è / sta finendo / finito), confezioni di scorta (quando si apre l'ultima va da sola nella spesa; quando si compra torna tra le scorte), controlli periodici, elenco base per Alis, foto; avvisi al mattino per scadenze e controlli |
| 🏠 Casa | ✅ Riparazioni per stanza, con cose da fare e cose da comprare (che vanno nella spesa in un tocco); stanze modificabili |
| 💶 Soldi | ✅ Movimenti (chi ha pagato cosa), rate in corso (PayPal, Shein, Klarna…), scadenze con rate pagate/rimanenti, riepilogo per categoria e per anno, budget con avvisi, esportazione Excel, copia di sicurezza e ripristino |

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

## Soldi

- Ogni spesa registra **chi l'ha pagata**: nel riepilogo si vede quanto ha pagato ognuna e per cosa.
- **Da pagare** raccoglie rate e scadenze: mutuo, finestre, assicurazione, ma anche gli acquisti a rate (PayPal in 3 rate, Shein, Klarna, Scalapay…). Con "✓ Pagata" la spesa viene registrata e la rata passa al mese dopo.
- **Rate in corso** (in Movimenti) mostra quanto resta da pagare per ogni acquisto a rate, diviso per persona.
- **Risparmio**: salvadanai (Vacanza, Per Alis, e quelli che volete) con obiettivo, scadenza e quanto mettere da parte al mese; **progetti e corsi** (patente, corsi vostri, danza, nuoto, musica di Alis…) con i loro costi: quando un costo è pagato finisce nei Movimenti.

I nomi delle due persone sono in `js/money.js` (`PEOPLE`) e devono essere uguali a "Il tuo nome" nelle impostazioni dell'app.

## Foto

Prodotti della spesa, riparazioni e messaggi possono avere delle foto (fino a 6). Sul telefono vengono rimpicciolite (massimo 1600 px) e perdono i dati nascosti come la posizione GPS; poi finiscono nello spazio privato `foto` di Supabase, nella cartella della propria casa: solo i membri della casa possono vederle (regole in [`supabase/photos.sql`](supabase/photos.sql)).

La copia di sicurezza in JSON contiene i nomi delle foto ma non le immagini.

## Avvisi sul telefono

Su iPhone (iOS 16.4 o successivo, app aperta dall'icona sulla schermata Home) l'app può mandare avvisi:

- 💬 messaggio nuovo in bacheca e 🛒 cose nuove nella spesa: arrivano all'altra persona (più prodotti aggiunti di seguito arrivano in un solo avviso);
- 💶 pagamenti che scadono oggi o domani, o già scaduti: al mattino;
- 🍽️ cena di stasera: nel pomeriggio;
- 🧴 scorte: al mattino, 30 e 7 giorni prima della scadenza e quando è scaduta, più una volta a settimana l'elenco delle cose da controllare.

Si attivano da 👤 → "Attiva gli avvisi", e ognuna sceglie quali ricevere.

Per farli funzionare servono, una volta sola:
1. eseguire [`supabase/push.sql`](supabase/push.sql) nello SQL Editor di Supabase (tabelle e orari);
2. pubblicare la funzione [`supabase/functions/notify`](supabase/functions/notify/index.ts) con il nome `notify` e **senza** "Verify JWT" (la funzione controlla da sola chi la chiama).

Le chiavi per firmare gli avvisi le crea la funzione al primo avvio e restano in una tabella privata del database.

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
js/soldi.js           sezione Soldi (movimenti, da pagare, riepilogo)
js/money.js           categorie, importi, saldo tra le persone, scadenze
js/backup.js          esportazione Excel e copia di sicurezza
js/risparmio.js       salvadanai e progetti/corsi
js/push.js            avvisi sul telefono
js/photos.js          foto (rimpicciolite, salvate sul telefono e nel cloud privato)
js/scorte.js          scorte di casa (medicine, igiene, creme) con scadenze
js/dates.js           date in italiano
js/categories.js      reparti e riconoscimento automatico ("latte" → Latticini)
js/store.js           salvataggio sul telefono
js/sync.js            sincronizzazione con Supabase
js/settings.js        account e casa condivisa
js/config.js          indirizzo e chiave di Supabase
sw.js                 funzionamento offline
supabase/schema.sql   tabelle e regole di sicurezza del database
supabase/push.sql     tabelle e orari degli avvisi
supabase/photos.sql   spazio privato per le foto e sue regole
supabase/scorte.sql   tabella delle scorte
supabase/functions/   funzione del server che manda gli avvisi
```
