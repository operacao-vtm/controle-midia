// Avisos do Controle de Mídia (Firebase, o mesmo projeto do Painel de OS).
// Fica na raiz do repositório, ao lado do index.html, e recebe os avisos mesmo com o sistema fechado.
importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging-compat.js');
firebase.initializeApp({
  apiKey: 'AIzaSyBcZzBG3ADvSkXAk2IKTNbUvjD0-T08alk',
  authDomain: 'painel-de-os.firebaseapp.com',
  projectId: 'painel-de-os',
  storageBucket: 'painel-de-os.firebasestorage.app',
  messagingSenderId: '575243124952',
  appId: '1:575243124952:web:0ad5b1f2391dd369b0d7ad'
});
firebase.messaging();
self.addEventListener('notificationclick', function (e) {
  var d = (e.notification && e.notification.data) || {};
  if (!d.link) return;
  e.notification.close();
  e.waitUntil(clients.openWindow(d.link));
});
