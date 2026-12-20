const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const net = require('node:net');
const { once } = require('node:events');
const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');

const projectDir = path.resolve(__dirname, '..');
const temporaryDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sapica-test-'));
const databasePath = path.join(temporaryDir, 'test-ambulanta.db');

let serverProcess;
let serverUrl;
let doctorCookie;

function napraviTestBazu() {
    const db = new Database(databasePath);

    db.pragma('foreign_keys = ON');

    db.exec(`
        CREATE TABLE Doktor (
            idDoktora INTEGER PRIMARY KEY AUTOINCREMENT,
            ime TEXT,
            prezime TEXT,
            email TEXT,
            lozinka TEXT,
            specijalizacija TEXT
        );

        CREATE TABLE Ordinacija (
            idOrdinacija INTEGER PRIMARY KEY AUTOINCREMENT,
            naziv TEXT,
            adresa TEXT,
            brojProstorije TEXT
        );

        CREATE TABLE Pacijent (
            idPacijenta INTEGER PRIMARY KEY AUTOINCREMENT,
            ime TEXT,
            prezime TEXT,
            email TEXT,
            imeZivotinje TEXT,
            vrstaZivotinje TEXT,
            tekstProblema TEXT,
            telefon TEXT
        );

        CREATE TABLE TerminPregleda (
            idTerminPregleda INTEGER PRIMARY KEY AUTOINCREMENT,
            datum TEXT,
            vreme TEXT,
            cena INTEGER,
            idPacijenta INTEGER,
            idDoktora INTEGER,
            idOrdinacija INTEGER,
            status TEXT NOT NULL DEFAULT 'Na čekanju',
            FOREIGN KEY (idDoktora) REFERENCES Doktor(idDoktora),
            FOREIGN KEY (idOrdinacija) REFERENCES Ordinacija(idOrdinacija),
            FOREIGN KEY (idPacijenta) REFERENCES Pacijent(idPacijenta)
        );

        CREATE TABLE IzvestajPregleda (
            idIzvestaja INTEGER PRIMARY KEY AUTOINCREMENT,
            idTerminPregleda INTEGER,
            dijagnoza TEXT,
            terapija TEXT,
            napomena TEXT,
            FOREIGN KEY (idTerminPregleda)
                REFERENCES TerminPregleda(idTerminPregleda)
        );
    `);

    const lozinka = bcrypt.hashSync('Test123!', 10);

    db.prepare(`
        INSERT INTO Doktor
        (ime, prezime, email, lozinka, specijalizacija)
        VALUES (?, ?, ?, ?, ?)
    `).run('Test', 'Doktor', 'test@ sapica.rs'.replace(' ', ''), lozinka, 'Opsta veterina');

    db.prepare(`
        INSERT INTO Doktor
        (ime, prezime, email, lozinka, specijalizacija)
        VALUES (?, ?, ?, ?, ?)
    `).run('Drugi', 'Doktor', 'drugi@sapica.rs', lozinka, 'Hirurgija');

    db.prepare(`
        INSERT INTO Ordinacija (naziv, adresa, brojProstorije)
        VALUES
        ('Test ordinacija 1', 'Test adresa', '1'),
        ('Test ordinacija 2', 'Test adresa', '2')
    `).run();

    db.close();
}

function slobodanPort() {
    return new Promise((resolve, reject) => {
        const server = net.createServer();
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const port = server.address().port;
            server.close(() => resolve(port));
        });
    });
}

async function zahtev(url, opcije = {}, cookie = null) {
    const headers = { ...(opcije.headers || {}) };

    if (cookie) {
        headers.Cookie = cookie;
    }

    const odgovor = await fetch(`${serverUrl}${url}`, {
        ...opcije,
        headers,
    });

    const tekst = await odgovor.text();
    let podaci = tekst;

    try {
        podaci = tekst ? JSON.parse(tekst) : null;
    } catch {
        // HTML stranice ostaju običan tekst.
    }

    return { odgovor, podaci };
}

function postJson(url, telo, cookie = null) {
    return zahtev(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(telo),
    }, cookie);
}

function napraviZahtevZaPregled(datum, vreme) {
    return postJson('/zakazivanje', {
        imeVlasnika: 'Petar Petrovic',
        telefon: '0601234567',
        email: 'petar@example.com',
        imeZivotinje: 'Maza',
        vrstaZivotinje: 'Pas',
        datumPregleda: datum,
        vremePregleda: vreme,
        razlogPregleda: 'Redovan pregled',
    });
}

function izvuciIdZahteva(podaci) {
    const poklapanje = podaci.poruka.match(/Broj zahteva je (\d+)/);
    assert.ok(poklapanje, 'Odgovor treba da sadrži broj zahteva.');
    return Number(poklapanje[1]);
}

before(async () => {
    napraviTestBazu();

    const port = await slobodanPort();
    serverUrl = `http://127.0.0.1:${port}`;

    serverProcess = spawn(process.execPath, [path.join(projectDir, 'server.js')], {
        cwd: projectDir,
        env: {
            ...process.env,
            PORT: String(port),
            DB_PATH: databasePath,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
    });

    let izlazServera = '';
    serverProcess.stdout.on('data', data => izlazServera += data.toString());
    serverProcess.stderr.on('data', data => izlazServera += data.toString());

    let pokrenut = false;

    for (let pokusaj = 0; pokusaj < 60; pokusaj++) {
        if (serverProcess.exitCode !== null) {
            throw new Error(`Server nije pokrenut.\n${izlazServera}`);
        }

        try {
            const odgovor = await fetch(serverUrl);
            if (odgovor.status === 200) {
                pokrenut = true;
                break;
            }
        } catch {
            await new Promise(resolve => setTimeout(resolve, 250));
        }
    }

    if (!pokrenut) {
        serverProcess.kill();
        throw new Error(`Server nije postao dostupan.\n${izlazServera}`);
    }
});

after(async () => {
    if (serverProcess && serverProcess.exitCode === null) {
        const zavrsetak = once(serverProcess, 'exit');
        serverProcess.kill();
        await zavrsetak;
    }

    fs.rmSync(temporaryDir, { recursive: true, force: true });
});

test('Kompletan tok rada aplikacije Šapica', async () => {
    // 1. Provera javnih stranica.
    for (const stranica of ['/', '/prijava.html', '/termini.html', '/istorija.html']) {
        const { odgovor } = await zahtev(stranica);
        assert.equal(odgovor.status, 200, `Stranica ${stranica} treba da bude dostupna.`);
    }

    let stranica = await zahtev('/');
    assert.match(stranica.podaci, /formaZakazivanje/);
    assert.match(stranica.podaci, /name="imeVlasnika"/);

    stranica = await zahtev('/prijava.html');
    assert.match(stranica.podaci, /formaPrijava/);
    assert.match(stranica.podaci, /fetch\('\/prijava'/);

    stranica = await zahtev('/termini.html');
    assert.match(stranica.podaci, /moji-termini/);

    stranica = await zahtev('/istorija.html');
    assert.match(stranica.podaci, /istorija-pregleda/);

    // Doktorski panel mora biti zaštićen.
    let rezultat = await zahtev('/doktor.html');
    assert.equal(rezultat.odgovor.status, 401);

    // 2. Slanje zahteva – provera obaveznih polja i formata.
    rezultat = await postJson('/zakazivanje', {});
    assert.equal(rezultat.odgovor.status, 400);

    rezultat = await napraviZahtevZaPregled('10-01-2027', '09:00');
    assert.equal(rezultat.odgovor.status, 400);

    // 3. Slanje ispravnog zahteva.
    rezultat = await napraviZahtevZaPregled('2027-01-10', '09:00');
    assert.equal(rezultat.odgovor.status, 201);
    const prviId = izvuciIdZahteva(rezultat.podaci);

    // Zahtevi i ordinacije nisu dostupni bez prijave.
    rezultat = await zahtev('/zahtevi');
    assert.equal(rezultat.odgovor.status, 401);

    rezultat = await zahtev('/ordinacije');
    assert.equal(rezultat.odgovor.status, 401);

    // 4. Prijava – pogrešni i ispravni podaci.
    rezultat = await postJson('/prijava', {});
    assert.equal(rezultat.odgovor.status, 400);

    rezultat = await postJson('/prijava', {
        email: 'test@sapica.rs',
        lozinka: 'pogresna-lozinka',
    });
    assert.equal(rezultat.odgovor.status, 401);

    rezultat = await postJson('/prijava', {
        email: 'test@sapica.rs',
        lozinka: 'Test123!',
    });
    assert.equal(rezultat.odgovor.status, 200);
    assert.match(rezultat.odgovor.headers.get('set-cookie') || '', /connect\.sid=/);
    doctorCookie = rezultat.odgovor.headers.get('set-cookie').split(';')[0];

    // Provera sesije i zaštićenih stranica.
    rezultat = await zahtev('/provera-prijave', {}, doctorCookie);
    assert.equal(rezultat.odgovor.status, 200);
    assert.equal(rezultat.podaci.prijavljen, true);

    rezultat = await zahtev('/doktor.html', {}, doctorCookie);
    assert.equal(rezultat.odgovor.status, 200);
    assert.match(rezultat.podaci, /listaZahteva/);
    assert.match(rezultat.podaci, /zahtevi/);

    // 5. Učitavanje zahteva i ordinacija.
    rezultat = await zahtev('/zahtevi', {}, doctorCookie);
    assert.equal(rezultat.odgovor.status, 200);
    assert.ok(rezultat.podaci.some(z => z.idTerminPregleda === prviId));

    rezultat = await zahtev('/ordinacije', {}, doctorCookie);
    assert.equal(rezultat.odgovor.status, 200);
    assert.equal(rezultat.podaci.length, 2);

    // Neispravna ordinacija / cena ne smeju potvrditi termin.
    rezultat = await postJson(`/zahtevi/${prviId}/potvrdi`, {
        idOrdinacija: 999,
        cena: 2500,
    }, doctorCookie);
    assert.equal(rezultat.odgovor.status, 400);

    rezultat = await postJson(`/zahtevi/${prviId}/potvrdi`, {
        idOrdinacija: 1,
        cena: -10,
    }, doctorCookie);
    assert.equal(rezultat.odgovor.status, 400);

    // 6. Uspešno potvrđivanje termina.
    rezultat = await postJson(`/zahtevi/${prviId}/potvrdi`, {
        idOrdinacija: 1,
        cena: 2500,
    }, doctorCookie);
    assert.equal(rezultat.odgovor.status, 200);

    // Ponovno potvrđivanje istog zahteva nije dozvoljeno.
    rezultat = await postJson(`/zahtevi/${prviId}/potvrdi`, {
        idOrdinacija: 1,
        cena: 2500,
    }, doctorCookie);
    assert.equal(rezultat.odgovor.status, 404);

    // Potvrđen termin treba da se pojavi u listi zakazanih.
    rezultat = await zahtev('/moji-termini', {}, doctorCookie);
    assert.equal(rezultat.odgovor.status, 200);
    assert.ok(rezultat.podaci.some(t => t.idTerminPregleda === prviId));

    // 7. Provera zauzetosti istog doktora/ordinacije u istom terminu.
    let drugi = await napraviZahtevZaPregled('2027-01-10', '09:00');
    assert.equal(drugi.odgovor.status, 201);
    const drugiId = izvuciIdZahteva(drugi.podaci);

    rezultat = await postJson(`/zahtevi/${drugiId}/potvrdi`, {
        idOrdinacija: 1,
        cena: 2000,
    }, doctorCookie);
    assert.equal(rezultat.odgovor.status, 409);

    // 8. Odbijanje zahteva.
    rezultat = await postJson(`/zahtevi/${drugiId}/odbij`, {}, doctorCookie);
    assert.equal(rezultat.odgovor.status, 200);

    rezultat = await postJson(`/zahtevi/${drugiId}/odbij`, {}, doctorCookie);
    assert.equal(rezultat.odgovor.status, 404);

    // 9. Završavanje pregleda – dijagnoza je obavezna.
    rezultat = await postJson(`/termini/${prviId}/zavrsi`, {
        dijagnoza: '   ',
        terapija: 'Kontrola',
        napomena: '',
    }, doctorCookie);
    assert.equal(rezultat.odgovor.status, 400);

    rezultat = await postJson(`/termini/${prviId}/zavrsi`, {
        dijagnoza: 'Upala uha',
        terapija: 'Propisana terapija',
        napomena: 'Kontrola za sedam dana',
    }, doctorCookie);
    assert.equal(rezultat.odgovor.status, 200);

    // Završeni termin više nije u listi zakazanih.
    rezultat = await zahtev('/moji-termini', {}, doctorCookie);
    assert.equal(rezultat.odgovor.status, 200);
    assert.equal(rezultat.podaci.some(t => t.idTerminPregleda === prviId), false);

    // 10. Izveštaj treba da bude prikazan u istoriji.
    rezultat = await zahtev('/istorija-pregleda', {}, doctorCookie);
    assert.equal(rezultat.odgovor.status, 200);

    const zavrsenPregled = rezultat.podaci.find(p => p.idTerminPregleda === prviId);
    assert.ok(zavrsenPregled);
    assert.equal(zavrsenPregled.dijagnoza, 'Upala uha');
    assert.equal(zavrsenPregled.terapija, 'Propisana terapija');
    assert.equal(zavrsenPregled.napomena, 'Kontrola za sedam dana');

    // Isti pregled ne može ponovo da se završi.
    rezultat = await postJson(`/termini/${prviId}/zavrsi`, {
        dijagnoza: 'Ponovljeni unos',
    }, doctorCookie);
    assert.equal(rezultat.odgovor.status, 400);

    // 11. Odjava i ponovna provera zaštite.
    rezultat = await zahtev('/odjava', { method: 'POST' }, doctorCookie);
    assert.equal(rezultat.odgovor.status, 200);

    rezultat = await zahtev('/provera-prijave', {}, doctorCookie);
    assert.equal(rezultat.odgovor.status, 401);

    rezultat = await zahtev('/istorija-pregleda', {}, doctorCookie);
    assert.equal(rezultat.odgovor.status, 401);
});
