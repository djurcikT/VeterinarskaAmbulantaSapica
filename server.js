const express = require('express');
const Database = require('better-sqlite3');
const path = require('path');

const app = express();
const PORT = 3000;
const putanjaBaze = path.join(__dirname, 'ambulanta.db');
const db = new Database(putanjaBaze);

// Uključivanje provere stranih ključeva u SQLite bazi.
db.pragma('foreign_keys = ON');

// Dodavanje kolone za telefon ako još ne postoji u tabeli Pacijent.
const kolonePacijenta = db
    .prepare('PRAGMA table_info("Pacijent")')
    .all();
const postojiTelefon = kolonePacijenta.some(
    (kolona) => kolona.name === 'telefon',
);
if (!postojiTelefon) {
    db.exec('ALTER TABLE "Pacijent" ADD COLUMN "telefon" TEXT');
}

app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(express.static(__dirname));

// Obrada zahteva za zakazivanje pregleda.
app.post('/zakazivanje', (req, res) => {
    const {
        imeVlasnika,
        telefon,
        email,
        imeZivotinje,
        vrstaZivotinje,
        datumPregleda,
        vremePregleda,
        razlogPregleda,
    } = req.body;

    // Provera obaveznih polja iz formulara.
    if (
        !imeVlasnika ||
        !telefon ||
        !imeZivotinje ||
        !vrstaZivotinje ||
        !datumPregleda ||
        !vremePregleda ||
        !razlogPregleda
    ) {
        return res
            .status(400)
            .json({ poruka: 'Popunite sva obavezna polja.' });
    }

    // Provera formata datuma i vremena.
    if (
        !/^\d{4}-\d{2}-\d{2}$/.test(datumPregleda) ||
        !/^\d{2}:\d{2}$/.test(vremePregleda)
    ) {
        return res
            .status(400)
            .json({ poruka: 'Datum ili vreme nisu ispravno uneti.' });
    }

    try {
        // Automatski pronalazak prve slobodne kombinacije doktora i ordinacije.
        const slobodanRaspored = db
            .prepare(
                `
            SELECT Doktor.idDoktora, Ordinacija.idOrdinacija
            FROM Doktor
            CROSS JOIN Ordinacija
            WHERE NOT EXISTS (
                SELECT 1
                FROM TerminPregleda
                WHERE TerminPregleda.datum = ?
                  AND TerminPregleda.vreme = ?
                  AND (
                      TerminPregleda.idDoktora = Doktor.idDoktora
                      OR TerminPregleda.idOrdinacija = Ordinacija.idOrdinacija
                  )
            )
            ORDER BY Doktor.idDoktora, Ordinacija.idOrdinacija
            LIMIT 1
        `,
            )
            .get(datumPregleda, vremePregleda);

        if (!slobodanRaspored) {
            return res.status(409).json({
                poruka: 'Za izabrani termin nema slobodnog doktora i ordinacije. Izaberite drugo vreme.',
            });
        }

        // Upis pacijenta i termina izvršava se kao jedna celina.
        const zakazi = db.transaction(() => {
            const unosPacijenta = db.prepare(`
                INSERT INTO Pacijent
                (ime, prezime, email, telefon, imeZivotinje, vrstaZivotinje, tekstProblema)
                VALUES (?, ?, ?, ?, ?, ?, ?)
            `);

            const deloviImena = imeVlasnika.trim().split(/\s+/);
            const ime = deloviImena.shift();
            const prezime = deloviImena.join(' ');

            const pacijent = unosPacijenta.run(
                ime,
                prezime,
                email || null,
                telefon,
                imeZivotinje,
                vrstaZivotinje,
                razlogPregleda,
            );

            const unosTermina = db.prepare(`
                INSERT INTO TerminPregleda
                (datum, vreme, cena, idPacijenta, idDoktora, idOrdinacija)
                VALUES (?, ?, ?, ?, ?, ?)
            `);

            const termin = unosTermina.run(
                datumPregleda,
                vremePregleda,
                0,
                pacijent.lastInsertRowid,
                slobodanRaspored.idDoktora,
                slobodanRaspored.idOrdinacija,
            );

            return termin.lastInsertRowid;
        });

        const idTermina = zakazi();
        res.status(201).json({
            poruka: `Zahtev je uspešno poslat. Broj zahteva je ${idTermina}. Ambulanta će vas kontaktirati radi potvrde termina.`,
        });
    } catch (greska) {
        console.error('Greška pri čuvanju zakazivanja:', greska);
        res.status(500).json({
            poruka: 'Došlo je do greške prilikom čuvanja podataka.',
        });
    }
});

// Pokretanje veb-servera.
app.listen(PORT, () => {
    console.log(
        `Sajt je pokrenut na adresi http://localhost:${PORT}`,
    );
});
