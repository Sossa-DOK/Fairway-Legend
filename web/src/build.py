import os, sys
d = os.path.dirname(os.path.abspath(__file__))
portal = sys.argv[sys.argv.index('--portal') + 1] if '--portal' in sys.argv else ''
s = open(d + '/shell.html').read()
core = open(d + '/core.js').read().replace("if (typeof module !== 'undefined') module.exports = FL;", "")
s = s.replace('/*CORE*/', core).replace('/*AUDIO*/', open(d + '/audio.js').read()).replace('/*UI*/', open(d + '/portal.js').read() + '\n' + open(d + '/golfer.js').read() + '\n' + open(d + '/account.js').read() + '\n' + open(d + '/ui.js').read())
out = os.path.dirname(d) + '/index.html'
server = sys.argv[sys.argv.index('--server') + 1] if '--server' in sys.argv else ''
if server:
    # the game connects to this server unless the player changes it in Settings
    import json
    s = s.replace('<style>', '<script>window.FL_SERVER = ' + json.dumps(server.rstrip('/')) + ';</script>\n<style>', 1)
if portal == 'crazygames':
    # the SDK's documented script tag goes in <head>; the page still runs if it fails to load
    s = s.replace('<style>', '<script src="https://sdk.crazygames.com/crazygames-sdk-v3.js"></script>\n<script>window.FL_PORTAL = "crazygames";</script>\n<style>', 1)
    os.makedirs(os.path.dirname(d) + '/crazygames', exist_ok=True)
    out = os.path.dirname(d) + '/crazygames/index.html'
open(out, 'w').write(s)
print(out, len(s))
