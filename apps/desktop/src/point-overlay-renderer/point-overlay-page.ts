export const pointOverlayHtml = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta
      http-equiv="Content-Security-Policy"
      content="default-src 'none'; script-src 'self'; style-src 'self'; img-src data:; form-action 'none'; base-uri 'none'"
    />
    <title>VNBot</title>
    <link rel="stylesheet" href="tokens.css" />
    <link rel="stylesheet" href="point-overlay.css" />
  </head>
  <body>
    <div id="marks" aria-hidden="true"></div>
    <div id="highlight" class="highlight" hidden></div>
    <div id="chip" class="chip" role="status" aria-live="polite" hidden></div>
    <div id="region" class="region" hidden></div>
    <div id="live-outline" class="live-outline" aria-hidden="true" hidden></div>
    <div id="live-ripple" class="live-ripple" aria-hidden="true" hidden></div>
    <div id="pointer" class="pointer" aria-hidden="true" hidden>
      <svg viewBox="0 0 18 22" width="18" height="22">
        <path d="M2 1.5 L2 17.5 L6.2 13.6 L9.1 20.2 L11.9 19 L9.1 12.6 L14.8 12.6 Z" />
      </svg>
      <span id="badge" class="badge"></span>
    </div>
    <div id="notice" class="notice" role="status" aria-live="polite" hidden></div>
    <script src="point-overlay.js"></script>
  </body>
</html>`;

export const pointPermissionHtml = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta
      http-equiv="Content-Security-Policy"
      content="default-src 'none'; img-src data:; style-src 'self'; form-action 'none'; base-uri 'none'"
    />
    <link rel="stylesheet" href="tokens.css" />
    <link rel="stylesheet" href="point-permission.css" />
  </head>
  <body>
    <div draggable="true"><img alt="" width="32" height="32" /><strong></strong>⠿</div>
    <p></p>
    <button type="button"></button>
  </body>
</html>
`;
