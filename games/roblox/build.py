"""Pack src/*.lua into LiaStrike.rbxlx, a place file Roblox Studio opens directly."""
from pathlib import Path
from xml.sax.saxutils import escape

here = Path(__file__).parent
server = (here / 'src' / 'Server.lua').read_text(encoding='utf-8')
client = (here / 'src' / 'Client.lua').read_text(encoding='utf-8')
ref = iter(range(1, 1000))


def script(kind, name, source):
    return (f'<Item class="{kind}" referent="RBX{next(ref)}"><Properties>'
            f'<string name="Name">{name}</string>'
            f'<ProtectedString name="Source"><![CDATA[{source}]]></ProtectedString>'
            '</Properties></Item>')


def service(kind, inner=''):
    return f'<Item class="{kind}" referent="RBX{next(ref)}"><Properties><string name="Name">{kind}</string></Properties>{inner}</Item>'


place = ('<roblox xmlns:xmime="http://www.w3.org/2005/05/xmlmime" version="4">'
         + service('Workspace')
         + service('ServerScriptService', script('Script', 'LiaStrikeServer', server))
         + service('StarterPlayer', service('StarterPlayerScripts', script('LocalScript', 'LiaStrikeClient', client)))
         + service('ReplicatedStorage')
         + service('Lighting')
         + '</roblox>')
out = here / 'LiaStrike.rbxlx'
out.write_text(place, encoding='utf-8')
print('wrote', out, len(place), 'bytes')
assert ']]>' not in server + client, 'CDATA terminator inside a script'
_ = escape
