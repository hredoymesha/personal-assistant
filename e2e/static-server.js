const http = require('http');
const fs = require('fs');
const path = require('path');

function contentType(file) {
  if (file.endsWith('.html')) return 'text/html';
  if (file.endsWith('.js')) return 'text/javascript';
  if (file.endsWith('.css')) return 'text/css';
  if (file.endsWith('.json')) return 'application/json';
  return 'application/octet-stream';
}

// Serves the exported web app. A path that leaves the folder (../) gets index.html, like any unknown route.
function createStaticServer(root) {
  const base = path.resolve(root);
  return http.createServer((request, response) => {
    let file;
    try {
      file = path.resolve(base, `.${decodeURIComponent((request.url || '/').split('?')[0])}`);
    } catch {
      file = base;
    }
    if (!file.startsWith(base + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      file = path.join(base, 'index.html');
    }
    response.writeHead(200, { 'content-type': contentType(file) });
    fs.createReadStream(file).pipe(response);
  });
}

module.exports = { createStaticServer };
