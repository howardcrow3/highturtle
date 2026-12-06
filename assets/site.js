(function () {
  'use strict';

  // Signup form: send without leaving the page, fall back to a normal post.
  var form = document.getElementById('signup-form');
  var status = document.getElementById('form-status');

  if (form) {
    // Lets the server tell people using the page from scripts posting straight to the endpoint.
    var started = Date.now();
    var add = function (name, value) {
      var i = document.createElement('input');
      i.type = 'hidden'; i.name = name; i.value = value;
      form.appendChild(i);
    };
    add('_js', '1');
    add('_ts', String(started));
  }

  if (form && status && window.fetch) {
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      status.className = 'form-status';
      status.textContent = 'Sending…';
      fetch(form.action, {
        method: 'POST',
        body: new URLSearchParams(new FormData(form)),
        headers: { 'Accept': 'application/json' }
      }).then(function (res) {
        if (res.ok) {
          return res.json().then(function (d) { return d; }, function () { return {}; }).then(function (d) {
            form.reset();
            status.className = 'form-status is-ok';
            status.textContent = d.queued
              ? "You're on the list. We'll email you to confirm your address as soon as sending opens."
              : 'Almost done. Check your inbox and confirm your address.';
          });
        } else if (res.status === 400) {
          status.className = 'form-status is-error';
          status.textContent = 'That address does not look right. Check it and try again.';
        } else {
          throw new Error('bad response');
        }
      }).catch(function () {
        status.className = 'form-status is-error';
        status.textContent = 'That did not go through. Check the address and try again.';
      });
    });
  }
})();
