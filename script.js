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
