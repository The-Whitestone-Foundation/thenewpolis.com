"""Copy _site to _xmit/<host> and turn _headers and _redirects into xmit.toml.

xmit ignores Netlify's _headers and _redirects, so uploading _site by itself drops them.
"""
import json,re,sys,shutil,pathlib,collections,os
P=pathlib.Path
root=P(__file__).resolve().parents[2]
host=sys.argv[1]
site=root/'_site'
assert (site/'index.html').stat().st_size>500 and (site/'sitemap.xml').exists()
assert host in (site/'index.html').read_text()
assert json.loads((site/'pagefind/pagefind-entry.json').read_text())['languages']['en']['page_count'] > 0, 'Empty search index'
target=root/'_xmit'/host
shutil.rmtree(target.parent,ignore_errors=True)
target.parent.mkdir()
# The Actions runner keeps both trees on one filesystem and discards them after upload.
copy=os.link if os.getenv('GITHUB_ACTIONS')=='true' else shutil.copy2
shutil.copytree(site,target,copy_function=copy,ignore=shutil.ignore_patterns('backup','.gitkeep','.DS_Store','_headers','_redirects','.claude','.git','.env*','.codex','node_modules','*.bak'))
ls=[f for f in target.rglob('*') if f.is_file()]
tag_links = re.findall(r'href="(/tag/[^"]+/)"', (target/'tags/index.html').read_text())
tag_pages = {'/' + f.parent.relative_to(target).as_posix() + '/' for f in ls if f.parent.parent == target/'tag' and f.name == 'index.html'}
assert tag_pages and set(tag_links) == tag_pages, 'Tag directory and published tag pages differ'
print(host,len(ls),sum(f.stat().st_size for f in ls),collections.Counter(f.suffix for f in ls).most_common(18))
for f in ls:
 assert not any(p.startswith('.') and p!='.well-known' for p in f.relative_to(target).parts),f
 if f.suffix in ['.js','.txt','.html','.json','.xml','.md','.css','.map','.mjs','.yml']:
  assert not re.search(rb'-----BEGIN (?:OPENSSH |RSA |EC )?PRIVATE KEY|(?:XMIT_KEY|WHITESTONE_XMIT_API_KEY)\s*=\s*\S+',f.read_bytes()),f
q=lambda s: json.dumps(s,ensure_ascii=False)
lines=['404 = "404.html"'] if (target/'404.html').exists() else []
def header(path,k,v):
 lines.extend(['[[headers]]','on = '+q(path),'name = '+q(k),'value = '+q(v)])
def reg(s):
 return re.sub(r'([.\\+?^$()\[\]{}|])',r'\\\1',s)
if (site/'_headers').exists():
 groups=collections.defaultdict(list)
 for l in (site/'_headers').read_text().splitlines():
  if not l.strip() or l.strip().startswith('#'):continue
  if l.startswith('/'): path='^'+reg(l.strip()).replace('**','*').replace('*','.*')+'$'
  else:
   k,v=l.strip().split(':',1)
   if v.strip() not in groups[path,k]:groups[path,k].append(v.strip())
 for (p,k),vv in groups.items():
  header(p,k,', '.join(vv))
if (site/'_redirects').exists():
 rules=[]
 for l in (site/'_redirects').read_text().splitlines():
  if not l.strip() or l.strip().startswith('#'):continue
  parts=l.split()
  if len(parts)!=3: print('malformed',l[:80]);continue
  a,b,c=parts
  if a==b or a.replace('*',':splat')==b or c in ('410','200'):continue
  if c!='301':print('other',c);continue
  if '*' in a and a.endswith('.pdf') and b.endswith(':splat'):b+='.pdf'
  elif '*' in a and '.' in a.split('*')[-1] and b.endswith(':splat'):b+=a.split('*')[-1]
  names=[]
  def repl(m):
   n=m[0]
   names.append('splat' if n=='*' else n[1:])
   return '(.*)' if n=='*' else '([^/]+)'
  path='^'+re.sub(r'\*|:[A-Za-z0-9_]+',repl,reg(a))+'$'
  for i,name in enumerate(names):b=b.replace(':'+name,'$'+str(i+1))
  rules.append((('*' in a or ':' in a),path,b))
 for _,p,b in sorted(rules,key=lambda x:x[0]):
  lines.extend(['[[redirects]]','from = '+q(p),'to = '+q(b),'permanent = true'])
print('headers',lines.count('[[headers]]'),'redirects',lines.count('[[redirects]]'))
(target/'xmit.toml').write_text('\n'.join(lines)+'\n')
