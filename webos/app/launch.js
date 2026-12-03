(function () {
    function launch() {
        if (!navigator.onLine) {
            document.getElementById('message').textContent = 'Conecte sua TV à internet e tente novamente.';
            document.getElementById('retry').focus();
            return;
        }
        window.location.replace(window.MISERIAFLIX_TV_URL);
    }
    document.getElementById('retry').addEventListener('click', launch);
    window.addEventListener('online', launch);
    launch();
})();
