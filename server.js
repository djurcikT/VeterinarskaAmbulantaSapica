const express = require('express');
const Database = require('better-sqlite3');
const path = require('path');
const bcrypt = require('bcryptjs');
const session = require('express-session');

const app = express();
const PORT = 3000;

// Povezivanje sa bazom podataka.
const putanjaBaze = path.join(__dirname, 'ambulanta.db');
const db = new Database(putanjaBaze);

// Uključivanje provere stranih ključeva.
db.pragma('foreign_keys = ON');

// Hashiranje postojećih lozinki koje još nisu zaštićene.
const doktori = db
    .prepare('SELECT idDoktora, lozinka FROM Doktor')
    .all();

const izmeniLozinku = db.prepare(`
    UPDATE Doktor
    SET lozinka = ?
    WHERE idDoktora = ?
`);

doktori.forEach((doktor) => {
    if (!/^\$2[aby]\$/.test(doktor.lozinka)) {
        const hashLozinke = bcrypt.hashSync(doktor.lozinka, 10);
        izmeniLozinku.run(hashLozinke, doktor.idDoktora);
    }
});

// Omogućavanje prijema podataka iz formulara.
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

// Pamćenje prijavljenog doktora.
app.use(
    session({
        secret: 'sapica-tajni-kljuc-za-sesiju-2026',
        resave: false,
        saveUninitialized: false,
        cookie: {
            httpOnly: true,
            secure: false,
            sameSite: 'lax',
            maxAge: 60 * 60 * 1000,
        },
    }),
);

// Slanje zahteva za pregled.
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

    // Provera obaveznih polja.
    if (
        !imeVlasnika ||
        !telefon ||
        !imeZivotinje ||
        !vrstaZivotinje ||
        !datumPregleda ||
        !vremePregleda ||
        !razlogPregleda
    ) {
        return res.status(400).json({
            poruka: 'Popunite sva obavezna polja.',
        });
    }

    // Provera formata datuma i vremena.
    if (
        !/^\d{4}-\d{2}-\d{2}$/.test(datumPregleda) ||
        !/^\d{2}:\d{2}$/.test(vremePregleda)
    ) {
        return res.status(400).json({
            poruka: 'Datum ili vreme nisu ispravno uneti.',
        });
    }

    try {
        // Upisivanje pacijenta i zahteva u bazu.
        const sacuvajZahtev = db.transaction(() => {
            // Razdvajanje imena i prezimena vlasnika.
            const deloviImena = imeVlasnika.trim().split(/\s+/);
            const ime = deloviImena.shift();
            const prezime = deloviImena.join(' ');

            // Čuvanje podataka o pacijentu.
            const unosPacijenta = db.prepare(`
                INSERT INTO Pacijent
                (ime, prezime, email, telefon,
                 imeZivotinje, vrstaZivotinje, tekstProblema)
                VALUES (?, ?, ?, ?, ?, ?, ?)
            `);

            const pacijent = unosPacijenta.run(
                ime,
                prezime,
                email || null,
                telefon,
                imeZivotinje,
                vrstaZivotinje,
                razlogPregleda,
            );

            // Čuvanje zahteva za pregled.
            // Doktor, ordinacija i cena se određuju naknadno.
            const unosTermina = db.prepare(`
                INSERT INTO TerminPregleda
                (datum, vreme, cena, idPacijenta,
                 idDoktora, idOrdinacija, status)
                VALUES (?, ?, NULL, ?, NULL, NULL, 'Na čekanju')
            `);

            const termin = unosTermina.run(
                datumPregleda,
                vremePregleda,
                pacijent.lastInsertRowid,
            );

            return termin.lastInsertRowid;
        });

        const idZahteva = sacuvajZahtev();

        res.status(201).json({
            poruka: `Zahtev je uspešno poslat! Broj zahteva je ${idZahteva}. Ambulanta će vas kontaktirati radi potvrde termina.`,
        });
    } catch (greska) {
        console.error('Greška pri čuvanju zahteva:', greska);

        res.status(500).json({
            poruka: 'Došlo je do greške prilikom čuvanja podataka.',
        });
    }
});

// Provera da li je doktor prijavljen.
function proveriPrijavu(req, res, next) {
    if (!req.session.doktor) {
        return res.status(401).json({
            poruka: 'Morate se prijaviti da biste pristupili ovoj stranici.',
        });
    }

    next();
}

// Provera podataka o trenutno prijavljenom doktoru.
app.get('/provera-prijave', proveriPrijavu, (req, res) => {
    res.json({
        prijavljen: true,
        doktor: req.session.doktor,
    });
});

// Prikaz svih zahteva koji čekaju obradu.
app.get('/zahtevi', proveriPrijavu, (req, res) => {
    try {
        const zahtevi = db
            .prepare(
                `
            SELECT
                TerminPregleda.idTerminPregleda,
                TerminPregleda.datum,
                TerminPregleda.vreme,
                TerminPregleda.status,
                Pacijent.ime,
                Pacijent.prezime,
                Pacijent.telefon,
                Pacijent.email,
                Pacijent.imeZivotinje,
                Pacijent.vrstaZivotinje,
                Pacijent.tekstProblema
            FROM TerminPregleda
            JOIN Pacijent
                ON TerminPregleda.idPacijenta = Pacijent.idPacijenta
            WHERE TerminPregleda.status = 'Na čekanju'
            ORDER BY TerminPregleda.datum, TerminPregleda.vreme
        `,
            )
            .all();

        res.json(zahtevi);
    } catch (greska) {
        console.error('Greška pri učitavanju zahteva:', greska);

        res.status(500).json({
            poruka: 'Nije moguće učitati zahteve.',
        });
    }
});

// Prijava doktora.
app.post('/prijava', (req, res) => {
    const { email, lozinka } = req.body;

    if (!email || !lozinka) {
        return res.status(400).json({
            poruka: 'Unesite email i lozinku.',
        });
    }

    try {
        const doktor = db
            .prepare(
                `
            SELECT * FROM Doktor
            WHERE email = ?
        `,
            )
            .get(email);

        if (!doktor || !bcrypt.compareSync(lozinka, doktor.lozinka)) {
            return res.status(401).json({
                poruka: 'Pogrešan email ili lozinka.',
            });
        }

        req.session.doktor = {
            idDoktora: doktor.idDoktora,
            ime: doktor.ime,
            prezime: doktor.prezime,
            specijalizacija: doktor.specijalizacija,
        };

        res.json({
            poruka: 'Uspešno ste se prijavili.',
            doktor: req.session.doktor,
        });
    } catch (greska) {
        console.error('Greška pri prijavi:', greska);

        res.status(500).json({
            poruka: 'Došlo je do greške prilikom prijave.',
        });
    }
});

// Odjava doktora.
app.post('/odjava', (req, res) => {
    req.session.destroy((greska) => {
        if (greska) {
            return res.status(500).json({
                poruka: 'Odjava nije uspela.',
            });
        }

        res.clearCookie('connect.sid');

        res.json({
            poruka: 'Uspešno ste se odjavili.',
        });
    });
});

// Zaštita stranice doktorskog panela.
app.get('/doktor.html', proveriPrijavu, (req, res) => {
    res.sendFile(path.join(__dirname, 'doktor.html'));
});

// Omogućavanje pristupa ostalim javnim fajlovima.
app.use(express.static(__dirname));

// Pokretanje servera.
app.listen(PORT, () => {
    console.log(
        `Sajt je pokrenut na adresi http://localhost:${PORT}`,
    );
});
