# Automatizovani testovi za Šapicu

## Pokretanje testova

1. Otvorite terminal u glavnom folderu projekta.
2. Instalirajte pakete (ako već nisu instalirani):

   ```bash
   npm install
   ```

3. Pokrenite testove:

   ```bash
   npm test
   ```

Testovi koriste ugrađeni Node.js test runner (`node:test`) i postojeće projektne pakete.
Potrebna je Node.js verzija 18 ili novija.

## Šta testovi proveravaju

- dostupnost početne stranice, stranice za prijavu, zakazanih pregleda i istorije;
- da je doktorski panel zaštićen od neprijavljenih korisnika;
- slanje zahteva i proveru obaveznih polja i formata datuma;
- prijavu sa pogrešnim i ispravnim podacima;
- sesiju doktora i odjavu;
- učitavanje zahteva i ordinacija;
- potvrđivanje i odbijanje zahteva;
- proveru zauzetosti doktora/ordinacije;
- prikaz potvrđenih pregleda;
- čuvanje izveštaja i promenu statusa u „Obavljen“;
- prikaz podataka u istoriji pregleda.

## Važno

Testovi automatski kreiraju posebnu privremenu SQLite bazu sa testnim doktorom i ordinacijama.
Ne koriste i ne menjaju vašu stvarnu datoteku `ambulanta.db`.

Testni nalog postoji samo u privremenoj bazi:
- Email: `test@sapica.rs`
- Lozinka: `Test123!`

Testovi proveravaju serverske rute i dostupnost HTML stranica. Ne simuliraju stvarno kliktanje u pregledaču niti proveravaju vizuelni izgled CSS-a.

## Izmene u server.js

Server sada prihvata opcione promenljive okruženja:
- `PORT` – port na kom se server pokreće (podrazumevano 3000);
- `DB_PATH` – putanja do SQLite baze (podrazumevano `ambulanta.db`).

To omogućava da se testovi pokrenu na posebnoj bazi, bez menjanja postojeće baze projekta.
