# AvvisoPrezzo

App web per monitorare il prezzo di prodotti scelti e ricevere un avviso nel browser quando il prezzo scende sotto la cifra decisa dall'utente.

## Funzioni

- Lista dei prodotti seguiti con prezzo attuale e prezzo obiettivo
- Andamento del prezzo con grafico
- Avvisi nel browser (notifiche) quando il prezzo raggiunge o scende sotto l'obiettivo
- Controllo manuale e automatico (mentre la pagina è aperta)
- Salvataggio locale nel browser (localStorage), nessun account richiesto
- Interfaccia in italiano, responsive per telefono e computer

## Uso

Apri `index.html` in un browser moderno, oppure pubblica la cartella su GitHub Pages.

## Sicurezza

- Nessun account o password: i dati restano solo nel browser dell'utente.
- Nessuna chiave o segreto nel codice del browser.
- Il recupero dei prezzi avviene tramite proxy CORS pubblico (solo lettura di pagine pubbliche).

## Note

Le notifiche e il controllo automatico funzionano solo mentre la pagina resta aperta in una scheda del browser.
