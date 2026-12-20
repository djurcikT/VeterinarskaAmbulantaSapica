const express = require('express');
const Database = require('better-sqlite3');
const path = require('path');
const bcrypt = require('bcryptjs');
const session = require('express-session');

const app = express();
const PORT = Number(process.env.PORT || 3000);

// Povezivanje sa bazom podataka.
const putanjaBaze = process.env.DB_PATH || path.join(__dirname, 'ambulanta.db');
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

// Učitavanje ordinacija iz baze.
app.get('/ordinacije', proveriPrijavu, (req, res) => {
    try {
        const ordinacije = db
            .prepare(
                `
            SELECT idOrdinacija, naziv, brojProstorije
            FROM Ordinacija
            ORDER BY idOrdinacija
        `,
            )
            .all();

        res.json(ordinacije);
    } catch (greska) {
        console.error('Greška pri učitavanju ordinacija:', greska);

        res.status(500).json({
            poruka: 'Nije moguće učitati ordinacije.',
        });
    }
});

// Prikaz svih potvrđenih pregleda za prijavljenog doktora.
app.get('/moji-termini', proveriPrijavu, (req, res) => {
    try {
        const termini = db
            .prepare(
                `
            SELECT
                TerminPregleda.idTerminPregleda,
                TerminPregleda.datum,
                TerminPregleda.vreme,
                TerminPregleda.cena,
                TerminPregleda.status,
                Pacijent.ime,
                Pacijent.prezime,
                Pacijent.telefon,
                Pacijent.email,
                Pacijent.imeZivotinje,
                Pacijent.vrstaZivotinje,
                Pacijent.tekstProblema,
                Ordinacija.naziv,
                Ordinacija.brojProstorije
            FROM TerminPregleda
            JOIN Pacijent
                ON TerminPregleda.idPacijenta = Pacijent.idPacijenta
            JOIN Ordinacija
                ON TerminPregleda.idOrdinacija = Ordinacija.idOrdinacija
            WHERE TerminPregleda.idDoktora = ?
              AND TerminPregleda.status = 'Potvrđen'
            ORDER BY TerminPregleda.datum, TerminPregleda.vreme
        `,
            )
            .all(req.session.doktor.idDoktora);

        res.json(termini);
    } catch (greska) {
        console.error('Greška pri učitavanju termina:', greska);

        res.status(500).json({
            poruka: 'Nije moguće učitati zakazane preglede.',
        });
    }
});

// Istorija završenih pregleda za prijavljenog doktora.
app.get('/istorija-pregleda', proveriPrijavu, (req, res) => {
    try {
        const pregledi = db
            .prepare(
                `
            SELECT
                TerminPregleda.idTerminPregleda,
                TerminPregleda.datum,
                TerminPregleda.vreme,
                TerminPregleda.cena,
                Pacijent.ime,
                Pacijent.prezime,
                Pacijent.imeZivotinje,
                Pacijent.vrstaZivotinje,
                Pacijent.tekstProblema,
                IzvestajPregleda.dijagnoza,
                IzvestajPregleda.terapija,
                IzvestajPregleda.napomena
            FROM TerminPregleda
            JOIN Pacijent
                ON TerminPregleda.idPacijenta = Pacijent.idPacijenta
            JOIN IzvestajPregleda
                ON TerminPregleda.idTerminPregleda = IzvestajPregleda.idTerminPregleda
            WHERE TerminPregleda.idDoktora = ?
              AND TerminPregleda.status = 'Obavljen'
            ORDER BY TerminPregleda.datum DESC, TerminPregleda.vreme DESC
        `,
            )
            .all(req.session.doktor.idDoktora);

        res.json(pregledi);
    } catch (greska) {
        console.error('Greška pri učitavanju istorije:', greska);

        res.status(500).json({
            poruka: 'Nije moguće učitati istoriju pregleda.',
        });
    }
});

// Potvrđivanje zahteva za pregled.
app.post('/zahtevi/:id/potvrdi', proveriPrijavu, (req, res) => {
    const idZahteva = Number(req.params.id);
    const idOrdinacija = Number(req.body.idOrdinacija);
    const cena = Number(req.body.cena);

    if (
        !Number.isInteger(idZahteva) ||
        !Number.isInteger(idOrdinacija) ||
        !Number.isFinite(cena) ||
        cena < 0
    ) {
        return res.status(400).json({
            poruka: 'Proverite izabranu ordinaciju i cenu.',
        });
    }

    try {
        const zahtev = db
            .prepare(
                `
            SELECT datum, vreme, status
            FROM TerminPregleda
            WHERE idTerminPregleda = ?
        `,
            )
            .get(idZahteva);

        if (!zahtev || zahtev.status !== 'Na čekanju') {
            return res.status(404).json({
                poruka: 'Zahtev ne postoji ili je već obrađen.',
            });
        }

        const ordinacija = db
            .prepare(
                `
            SELECT idOrdinacija
            FROM Ordinacija
            WHERE idOrdinacija = ?
        `,
            )
            .get(idOrdinacija);

        if (!ordinacija) {
            return res.status(400).json({
                poruka: 'Izabrana ordinacija ne postoji.',
            });
        }

        // Provera da li su doktor ili ordinacija već zauzeti.
        const zauzetTermin = db
            .prepare(
                `
            SELECT idTerminPregleda
            FROM TerminPregleda
            WHERE datum = ?
              AND vreme = ?
              AND status != 'Odbijen'
              AND idTerminPregleda != ?
              AND (
                  idDoktora = ?
                  OR idOrdinacija = ?
              )
            LIMIT 1
        `,
            )
            .get(
                zahtev.datum,
                zahtev.vreme,
                idZahteva,
                req.session.doktor.idDoktora,
                idOrdinacija,
            );

        if (zauzetTermin) {
            return res.status(409).json({
                poruka: 'Doktor ili ordinacija su već zauzeti u izabranom terminu.',
            });
        }

        const rezultat = db
            .prepare(
                `
            UPDATE TerminPregleda
            SET idDoktora = ?,
                idOrdinacija = ?,
                cena = ?,
                status = 'Potvrđen'
            WHERE idTerminPregleda = ?
              AND status = 'Na čekanju'
        `,
            )
            .run(
                req.session.doktor.idDoktora,
                idOrdinacija,
                cena,
                idZahteva,
            );

        if (rezultat.changes === 0) {
            return res.status(409).json({
                poruka: 'Zahtev je već obrađen.',
            });
        }

        res.json({
            poruka: 'Pregled je uspešno potvrđen.',
        });
    } catch (greska) {
        console.error('Greška pri potvrđivanju pregleda:', greska);

        res.status(500).json({
            poruka: 'Došlo je do greške pri potvrđivanju pregleda.',
        });
    }
});

// Odbijanje zahteva za pregled.
app.post('/zahtevi/:id/odbij', proveriPrijavu, (req, res) => {
    const idZahteva = Number(req.params.id);

    if (!Number.isInteger(idZahteva)) {
        return res.status(400).json({
            poruka: 'Neispravan broj zahteva.',
        });
    }

    try {
        const rezultat = db
            .prepare(
                `
            UPDATE TerminPregleda
            SET status = 'Odbijen'
            WHERE idTerminPregleda = ?
              AND status = 'Na čekanju'
        `,
            )
            .run(idZahteva);

        if (rezultat.changes === 0) {
            return res.status(404).json({
                poruka: 'Zahtev ne postoji ili je već obrađen.',
            });
        }

        res.json({
            poruka: 'Zahtev je odbijen.',
        });
    } catch (greska) {
        console.error('Greška pri odbijanju zahteva:', greska);

        res.status(500).json({
            poruka: 'Došlo je do greške pri odbijanju zahteva.',
        });
    }
});

// Čuvanje izveštaja i završavanje pregleda.
app.post('/termini/:id/zavrsi', proveriPrijavu, (req, res) => {
    const idTermina = Number(req.params.id);

    const { dijagnoza, terapija, napomena } = req.body;

    if (
        !Number.isInteger(idTermina) ||
        !dijagnoza ||
        !dijagnoza.trim()
    ) {
        return res.status(400).json({
            poruka: 'Morate uneti dijagnozu.',
        });
    }

    try {
        const zavrsiPregled = db.transaction(() => {
            // Provera da li pregled pripada prijavljenom doktoru.
            const termin = db
                .prepare(
                    `
                SELECT idTerminPregleda
                FROM TerminPregleda
                WHERE idTerminPregleda = ?
                  AND idDoktora = ?
                  AND status = 'Potvrđen'
            `,
                )
                .get(idTermina, req.session.doktor.idDoktora);

            if (!termin) {
                throw new Error(
                    'Pregled ne postoji ili je već obrađen.',
                );
            }

            // Čuvanje izveštaja.
            db.prepare(
                `
                INSERT INTO IzvestajPregleda
                (idTerminPregleda, dijagnoza, terapija, napomena)
                VALUES (?, ?, ?, ?)
            `,
            ).run(
                idTermina,
                dijagnoza.trim(),
                terapija || '',
                napomena || '',
            );

            // Promena statusa pregleda.
            db.prepare(
                `
                UPDATE TerminPregleda
                SET status = 'Obavljen'
                WHERE idTerminPregleda = ?
            `,
            ).run(idTermina);
        });

        zavrsiPregled();

        res.json({
            poruka: 'Pregled je uspešno završen i izveštaj je sačuvan.',
        });
    } catch (greska) {
        console.error('Greška pri završavanju pregleda:', greska);

        res.status(400).json({
            poruka: greska.message || 'Greška pri čuvanju izveštaja.',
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
