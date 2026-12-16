import os,sys
d=os.path.dirname(os.path.abspath(__file__))
s=open(d+'/shell.html').read()
core=open(d+'/core.js').read().replace("if (typeof module !== 'undefined') module.exports = FL;","")
s=s.replace('/*CORE*/',core).replace('/*AUDIO*/',open(d+'/audio.js').read()).replace('/*UI*/',open(d+'/ui.js').read())
open(os.path.dirname(d)+'/index.html','w').write(s)
print(len(s))
