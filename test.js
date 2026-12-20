// Automatsko testiranje aplikacije "Šapica" – Playwright + Node.js test runner
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const { chromium } = require("playwright");
const Database = require("better-sqlite3");
const bcrypt = require("bcryptjs");
const { spawn } = require("node:child_process");

const URL = "http://localhost:3000";
let server, browser, page;

before(async () => {
  // Test doktor sa poznatom lozinkom (samo u test bazi)
  const db = new Database("ambulanta.db");
  db.prepare("UPDATE Doktor SET lozinka = ? WHERE email = ?").run(
    bcrypt.hashSync("test123", 10),
    "milica@ambulanta.rs",
  );
  db.close();

  server = spawn("node", ["server.js"], { stdio: "ignore" });
  await new Promise((r) => setTimeout(r, 1500));
  browser = await chromium.launch();
});

after(async () => {
  await browser.close();
  server.kill();
});

test.beforeEach(async () => {
  page = await browser.newPage();
});

// TC1: Zakazivanje pregleda sa ispravnim podacima
test("TC1 - uspešno zakazivanje pregleda", async () => {
  await page.goto(URL);
  await page.fill('[name="imeVlasnika"]', "Marko Marković");
  await page.fill('[name="telefon"]', "0641234567");
  await page.fill('[name="email"]', "marko@test.rs");
  await page.fill('[name="imeZivotinje"]', "Reks");
  await page.selectOption('[name="vrstaZivotinje"]', "Pas");
  await page.fill('[name="datumPregleda"]', "2027-01-15");
  await page.fill('[name="vremePregleda"]', "10:30");
  await page.fill('[name="razlogPregleda"]', "Redovna vakcinacija");
  await page.click("#dugmeSlanje");

  const poruka = page.locator("#porukaForme");
  await poruka.waitFor();
  await page.waitForFunction(() =>
    document.getElementById("porukaForme").textContent.includes("uspešno"),
  );
  assert.match(await poruka.textContent(), /Zahtev je uspešno poslat/);

  const db = new Database("ambulanta.db", { readonly: true });
  const red = db
    .prepare(
      `SELECT status FROM TerminPregleda t
        JOIN Pacijent p ON p.idPacijenta = t.idPacijenta
        WHERE p.imeZivotinje = 'Reks' AND t.datum = '2027-01-15'`,
    )
    .get();
  db.close();
  assert.strictEqual(red.status, "Na čekanju");
});

// TC2: Prijava doktora sa pogrešnom lozinkom
test("TC2 - prijava sa pogrešnom lozinkom", async () => {
  await page.goto(URL + "/prijava.html");
  await page.fill("#email", "milica@ambulanta.rs");
  await page.fill("#lozinka", "pogresnaLozinka");
  await page.click("#dugmePrijava");

  await page.waitForFunction(() =>
    document.getElementById("poruka").textContent.includes("Pogrešan"),
  );
  assert.match(await page.textContent("#poruka"), /Pogrešan email ili lozinka/);
  assert.ok(page.url().endsWith("/prijava.html"));
});

// TC3: Uspešna prijava doktora i prikaz zahteva u panelu
test("TC3 - prijava doktora i prikaz zahteva", async () => {
  await page.goto(URL + "/prijava.html");
  await page.fill("#email", "milica@ambulanta.rs");
  await page.fill("#lozinka", "test123");
  await page.click("#dugmePrijava");

  await page.waitForURL("**/doktor.html");
  await page.waitForFunction(
    () => document.getElementById("listaZahteva").children.length > 0,
  );
  assert.match(await page.textContent("#dobrodoslica"), /Milica/);
  assert.match(await page.textContent("#listaZahteva"), /Reks/);
});

// TC4: Neprijavljeni korisnik ne može da otvori doktorski panel
test("TC4 - zaštita doktorskog panela", async () => {
  const odgovor = await page.request.get(URL + "/doktor.html");
  assert.strictEqual(odgovor.status(), 401);
});
