// Forwards a Google sign-in landing (?code=… for Supabase, ?id_token=… for
// Firebase, or #error=…) to the Android app through its custom URL scheme.
// Kept as a separate file: the site's CSP allows only same-origin scripts, no
// inline ones. See native.html and src/features/auth/nativeReturn.ts.
;(function () {
  var search = location.search || ''
  var hash = location.hash ? location.hash.slice(1) : ''
  var query = search.slice(1)
  if (hash) query = query ? query + '&' + hash : hash
  var target = 'com.liquidityradar.app://auth' + (query ? '?' + query : '')
  var open = document.getElementById('open')
  var msg = document.getElementById('msg')
  var title = document.getElementById('title')
  open.href = target
  if (/(^|&)error(_description)?=/.test(query)) {
    title.textContent = 'Sign-in did not finish'
    var m = /(?:^|&)error_description=([^&]*)/.exec(query)
    msg.textContent = m ? decodeURIComponent(m[1].replace(/\+/g, ' ')) : 'Google reported an error.'
    msg.className = 'err'
  } else if (!/(^|&)(code|id_token)=/.test(query)) {
    title.textContent = 'Nothing to hand over'
    msg.textContent = 'Open this page from the sign-in flow in the Liquidity Radar app.'
    return
  }
  // Hand over; if the app does not pick it up within a moment, leave a button.
  location.replace(target)
  setTimeout(function () {
    msg.textContent = 'If the app did not open on its own, tap the button below.'
  }, 2500)
})()
