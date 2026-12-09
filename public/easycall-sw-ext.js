/* global self, clients */

self.addEventListener('notificationclick', function (event) {
  var notification = event.notification;
  var data = (notification && notification.data) || {};
  var rawTag = notification && typeof notification.tag === 'string' ? notification.tag : '';
  var callId =
    typeof data.callId === 'string' && data.callId
      ? data.callId
      : rawTag.indexOf('call-') === 0
        ? rawTag.slice(5)
        : '';

  if (notification && typeof notification.close === 'function') {
    notification.close();
  }

  if (!callId) {
    event.waitUntil(
      clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (windowClients) {
        for (var i = 0; i < windowClients.length; i++) {
          var client = windowClients[i];
          if ('focus' in client) {
            return client.focus();
          }
        }
        if (clients.openWindow) {
          return clients.openWindow(typeof data.url === 'string' && data.url ? data.url : '/');
        }
        return undefined;
      })
    );
    return;
  }

  var action = event.action === 'accept' || event.action === 'decline' ? event.action : 'open';

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (windowClients) {
      if (windowClients && windowClients.length > 0) {
        var targetClient = windowClients[0];
        for (var i = 0; i < windowClients.length; i++) {
          if (windowClients[i].focused) {
            targetClient = windowClients[i];
            break;
          }
        }
        try {
          targetClient.postMessage({
            type: 'easycall:sw-call-action',
            action: action,
            callId: callId,
          });
        } catch {
          // Ignore postMessage failure
        }
        if (action !== 'decline' && 'focus' in targetClient) {
          return targetClient.focus();
        }
        return undefined;
      }

      if (action === 'decline') {
        return undefined;
      }

      if (clients.openWindow) {
        var nextUrl =
          '/?incomingCallId=' +
          encodeURIComponent(callId) +
          '&callAction=' +
          encodeURIComponent(action);
        return clients.openWindow(nextUrl);
      }
      return undefined;
    })
  );
});
