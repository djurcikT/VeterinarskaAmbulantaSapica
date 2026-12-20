const meniDugme = document.getElementById('meniDugme');
const glavniMeni = document.getElementById('glavniMeni');

meniDugme.addEventListener('click', function () {
    glavniMeni.classList.toggle('otvoren');
});

const linkoviMenija = glavniMeni.querySelectorAll('a');

linkoviMenija.forEach(function (link) {
    link.addEventListener('click', function () {
        glavniMeni.classList.remove('otvoren');
    });
});

const forma = document.getElementById('formaZakazivanje');
const porukaForme = document.getElementById('porukaForme');
const dugmeSlanje = document.getElementById('dugmeSlanje');

forma.addEventListener('submit', async function (dogadjaj) {
    dogadjaj.preventDefault();

    porukaForme.textContent = 'Slanje zahteva...';
    porukaForme.classList.remove('uspeh', 'greska');

    dugmeSlanje.disabled = true;

    try {
        const odgovor = await fetch('/zakazivanje', {
            method: 'POST',
            body: new URLSearchParams(new FormData(forma)),
        });

        const rezultat = await odgovor.json();

        if (!odgovor.ok) {
            throw new Error(rezultat.poruka);
        }

        porukaForme.textContent = rezultat.poruka;
        porukaForme.classList.add('uspeh');

        forma.reset();
    } catch (greska) {
        porukaForme.textContent =
            greska.message || 'Došlo je do greške. Pokušajte ponovo.';

        porukaForme.classList.add('greska');
    } finally {
        dugmeSlanje.disabled = false;
    }
});
