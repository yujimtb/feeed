import type { Metadata, Viewport } from 'next'
import { cookies } from 'next/headers'

export const metadata: Metadata = { title: 'feeed' }
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
}

const css = `
:root { color-scheme: light; background: #ffffff; color: #0f1419; }
@media (prefers-color-scheme: dark) {
  :root:not([data-theme='light']) { color-scheme: dark; background: #000000; color: #e7e9ea; }
}
:root[data-theme='light'] { color-scheme: light; background: #ffffff; color: #0f1419; }
:root[data-theme='dark'] { color-scheme: dark; background: #000000; color: #e7e9ea; }
body { margin: 0; font-family: system-ui, -apple-system, "Hiragino Sans", sans-serif; line-height: 1.5; background: inherit; color: inherit; }
`

// ハイドレーション前・bfcache復帰・他タブ変更・OS設定変更のすべてでテーマを一貫させる
const themeScript = `(function(){
var m=matchMedia('(prefers-color-scheme: dark)');
function saved(){
  var s=null;
  try{s=localStorage.getItem('theme')}catch(e){}
  if(s==='light'||s==='dark')return s;
  var cm=document.cookie.match(/(?:^|;\\s*)theme=(light|dark)(?:;|$)/);
  return cm?cm[1]:null;
}
function apply(){
  var s=saved();
  var t=s||(m.matches?'dark':'light');
  document.documentElement.dataset.theme=t;
  if(s){
    try{localStorage.setItem('theme',s)}catch(e){}
    if(!document.cookie.includes('theme='+s)){document.cookie='theme='+s+'; Path=/; Max-Age=31536000; SameSite=Lax'}
  }
  var metas=document.querySelectorAll('meta[name="theme-color"]');
  for(var i=1;i<metas.length;i++)metas[i].remove();
  var meta=metas[0];
  if(!meta){meta=document.createElement('meta');meta.name='theme-color';document.head.appendChild(meta)}
  meta.removeAttribute('media');
  meta.content=t==='dark'?'#000000':'#ffffff';
}
apply();
m.addEventListener('change',function(){if(!saved())apply()});
addEventListener('pageshow',apply);
addEventListener('storage',function(e){if(e.key==='theme')apply()});
})()`

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const raw = (await cookies()).get('theme')?.value
  const theme = raw === 'light' || raw === 'dark' ? raw : undefined
  return (
    <html lang="ja" data-theme={theme} suppressHydrationWarning>
      <head>
        {theme ? (
          <meta name="theme-color" content={theme === 'dark' ? '#000000' : '#ffffff'} />
        ) : (
          <>
            <meta name="theme-color" media="(prefers-color-scheme: light)" content="#ffffff" />
            <meta name="theme-color" media="(prefers-color-scheme: dark)" content="#000000" />
          </>
        )}
        <style>{css}</style>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>{children}</body>
    </html>
  )
}
