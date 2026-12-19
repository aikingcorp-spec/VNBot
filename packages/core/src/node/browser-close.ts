// Browser.close flushes cookies and profile databases; SIGTERM alone can discard recent cookies.
const CLOSE_BROWSER = `import base64, json, os, socket, sys, urllib.request
pid = sys.argv[1]
profile = ''
print_port = False
for arg in sys.argv[2:]:
    if arg == '--print-port':
        print_port = True
    elif not profile:
        profile = arg
data = open('/proc/' + pid + '/cmdline', 'rb').read().replace(b'\\0', b' ')
if profile:
    data = data.replace(b'--user-data-dir=' + profile.encode(), b' ', 1)
key = b'--remote-debugging-port='
start = len(data)
port = None
while True:
    start = data.rfind(key, 0, start)
    if start < 0:
        break
    if start == 0 or data[start - 1:start] == b' ':
        digits = bytearray()
        index = start + len(key)
        while index < len(data) and 48 <= data[index] <= 57:
            digits.append(data[index])
            index += 1
        if digits:
            port = int(digits)
            break
if port is None:
    raise SystemExit(1)
if print_port:
    print(port)
    raise SystemExit(0)
with urllib.request.urlopen('http://127.0.0.1:' + str(port) + '/json/version', timeout=2) as response:
    endpoint = json.load(response)['webSocketDebuggerUrl']
path = '/' + endpoint.split('/', 3)[3]
with socket.create_connection(('127.0.0.1', port), timeout=2) as connection:
    key = base64.b64encode(os.urandom(16)).decode()
    connection.sendall(('GET ' + path + ' HTTP/1.1\\r\\nHost: 127.0.0.1:' + str(port) + '\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\nSec-WebSocket-Key: ' + key + '\\r\\nSec-WebSocket-Version: 13\\r\\n\\r\\n').encode())
    response = b''
    while b'\\r\\n\\r\\n' not in response:
        chunk = connection.recv(4096)
        if not chunk: raise RuntimeError('browser debugger disconnected')
        response += chunk
    if b' 101 ' not in response.split(b'\\r\\n')[0]: raise RuntimeError('browser debugger rejected connection')
    payload = b'{"id":1,"method":"Browser.close"}'
    mask = os.urandom(4)
    connection.sendall(bytes([0x81, 0x80 | len(payload)]) + mask + bytes(value ^ mask[index % 4] for index, value in enumerate(payload)))
    connection.recv(4096)
`;

export function browserCloseProgram() {
  return CLOSE_BROWSER;
}
