"""Local TXT reader: connection values stay here, the model selects opaque references."""
import hashlib, os, re, shlex
from pathlib import Path

TEMPLATE='''礼部资源说明

在这里用自然语言写本项目的实验资源、用途和使用限制，礼部会负责理解和整理。
可以写 API 地址和模型、SSH 连接命令、GitHub 仓库、数据位置，以及各自用于哪个实验。
密钥请写在带 API key、token 或密码字样的一行。SSH 私钥请填写已有文件的路径，不粘贴私钥正文。
保存后，礼部下次被调用时会读取最新内容，不会因为保存而自动执行实验或唤醒员工。

以下填写你的资源：

'''
def ensure_notes(root,run):
    if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]{0,100}',run):raise ValueError('invalid run')
    folder=Path(root)/'resources/private';folder.mkdir(parents=True,exist_ok=True,mode=0o700)
    if folder.is_symlink() or folder.stat().st_uid!=os.getuid() or folder.stat().st_mode&0o077:raise ValueError('unsafe private folder')
    p=folder/(run+'.resources.txt')
    if not p.exists():
        fd=os.open(p,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
        with os.fdopen(fd,'w') as f:f.write(TEMPLATE)
    if p.is_symlink() or p.stat().st_uid!=os.getuid() or p.stat().st_mode&0o077:raise ValueError('unsafe resource notes')
    return p
def parse_notes(text):
    if len(text)>32000:raise ValueError('notes exceed 32000 characters')
    revision=hashlib.sha256(text.encode()).hexdigest();values={};fields=[]
    def field(value,kind,line):
        value=value.strip().strip('`"\'').rstrip('，。；;,')
        if not value:return ''
        key='v'+str(len(fields)+1);values[key]=value;fields.append({'id':key,'kind':kind,'line':line})
        return '[引用 '+key+' · '+kind+']'
    # Treat an entire private-key block as opaque; it may not be imported as an identity path.
    text=re.sub(r'-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|\Z)',lambda m:field(m[0],'private_key_block',text[:m.start()].count('\n')+1),text)
    output=[]
    labels={'url':r'(?:base[ _-]?url|api[ _-]?url|接口地址|API\s*地址|服务地址|url)', 'key':r'(?:api[ _-]?key|apikey|密钥|secret|(?:access[ _-]?)?token|令牌|password|密码|口令|key)', 'model':r'(?:model|模型)', 'host':r'(?:hostname|host|主机|服务器地址)', 'user':r'(?:username|用户名|user|账号)', 'port':r'(?:port|端口)', 'identityFile':r'(?:identityFile|私钥路径)', 'path':r'(?:数据路径|文件路径|path)', 'url_repo':r'(?:仓库|repository|repo)'}
    for number,line in enumerate(text.splitlines(),1):
        # A labelled credential consumes the rest of the line, including spaces/comments.
        secret=re.search(r'(?i)\b(?:api[ _-]?key|apikey|secret|access[ _-]?token|token|password|key)\s*(?:[:：=]|是)\s*(.+)|(?:密钥|密码|口令|令牌)\s*(?:[:：=]|是)\s*(.+)',line)
        if secret:
            start=secret.start(1) if secret.group(1) is not None else secret.start(2)
            value=secret.group(1) or secret.group(2);line=line[:start]+field(value,'secret',number)
        # Parse standard SSH connection instructions locally; never execute them.
        ssh=re.search(r'\bssh\s+[^\n]+',line)
        if ssh and '[引用' not in ssh[0]:
            try:
                tokens=shlex.split(ssh[0]);parts=[];i=1
                while i<len(tokens):
                    value=tokens[i]
                    if value in ['-p','-i','-l'] and i+1<len(tokens):parts.append(field(tokens[i+1],{'-p':'port','-i':'identityFile','-l':'user'}[value],number));i+=2;continue
                    if value=='-o':i+=2;continue
                    if not value.startswith('-') and '@' in value:
                        user,host=value.rsplit('@',1);parts.extend([field(user,'user',number),field(host,'host',number)])
                    i+=1
                if parts:line=line[:ssh.start()]+'SSH 连接：'+' '.join(parts)
            except ValueError:pass
        for kind,pattern in labels.items():
            m=re.match(r'^\s*(?:[-*]\s*)?('+pattern+r')\s*(?:[:：=]|是)\s*(.+)$',line,re.I)
            if m and '[引用' not in m[2]:line=line[:m.start(2)]+field(m[2],'url' if kind=='url_repo' else 'secret' if kind=='key' else kind,number);break
        line=re.sub(r'(?:https?|ssh)://[^\s，。；<>"\]\)]+|git@[A-Za-z0-9.-]+:[^\s，。；<>"\]\)]+',lambda m:field(m[0],'url',number),line)
        line=re.sub(r'(?<![\w/])/(?:[^\s,，;；<>"\]\)]+/)*[^\s,，;；<>"\]\)]+',lambda m:field(m[0],'path',number),line)
        # Unlabelled common token formats and long opaque strings are hidden too.
        line=re.sub(r'\b(?:sk-[A-Za-z0-9_-]+|gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+|[A-Za-z0-9_+/.=-]{24,})\b',lambda m:field(m[0],'secret',number),line)
        output.append(line)
    return {'revision':revision,'text':'\n'.join(output),'fields':fields},values
def read_notes(root,run):return parse_notes(ensure_notes(root,run).read_text())
def resolve_notes(root,run,args):
    public,values=read_notes(root,run)
    if args.get('notesRevision')!=public['revision']:raise ValueError('notes changed; read latest text before registering')
    allowed={'url','key','model','host','user','port','identityFile','token','path','password'};refs=args.get('references',{})
    if not isinstance(refs,dict) or set(refs)-allowed:raise ValueError('invalid references')
    kinds={f['id']:f['kind'] for f in public['fields']}
    private={}
    for name,ref in refs.items():
        if ref not in values or kinds[ref]=='private_key_block':raise ValueError('unknown or unsupported reference')
        value=values[ref]
        if name=='url' and value.startswith('git@'):
            host,repo=value.split(':',1);value='ssh://'+host+'/'+repo
        private[name]=value
    return {k:args[k] for k in ['id','kind','label','purpose'] if k in args}|{'private':private,'enabled':True}
