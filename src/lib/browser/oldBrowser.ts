/**
 * 오래된 브라우저 안내 (D-108 · D-110에서 둘로 나눔) — 앱이 아예 열리지 않는 휴대폰에서 흰 화면 대신 무엇을 하면 되는지 알린다.
 * 앱 파일은 iOS 16.4 · 크롬 111 이상용으로 만들어진다(Next 16 · Tailwind 4 기준). 그보다 오래되면 앱 스크립트를 읽지 못해
 * 앱 안에서는 안내할 방법이 없으므로, <body> 맨 앞에 옛 문법만 쓴 작은 스크립트를 둔다.
 * 판정은 기종 이름이 아니라 기능으로 한다.
 * - 열리지 않음(전체 화면 안내): 앱 스크립트가 쓰는 정규식 문법이 없음(iOS 16.4 전) · 화면 모양을 담는 층(@layer)이 없음(크롬 99 전)
 * - 색만 조금 다름(아래쪽 띠 · 닫으면 기억): 색 섞기(color-mix)가 없음(크롬 111 전) — 윈도우 7·8.1은 크롬 109까지만 나와 업데이트할 수 없는데,
 *   쓸 수 있는 화면을 매번 통째로 가리면 안 된다.
 */
export const OLD_BROWSER_ID = "old-browser";
export const OLD_BROWSER_KEY = "tk-site-intel:old-browser-ok";

export const OLD_BROWSER_SCRIPT = `(function(){try{
var js=true,layer=true,mix=true;
try{new RegExp("(?<!a)b")}catch(e){js=false}
try{layer=!!(window.CSSLayerBlockRule||window.CSSLayerStatementRule)}catch(e){}
try{mix=!!(window.CSS&&CSS.supports&&CSS.supports("color","color-mix(in srgb, red, blue)"))}catch(e){mix=false}
var hard=!js||!layer;
if(!hard&&mix)return;
if(!hard){try{if(localStorage.getItem("${OLD_BROWSER_KEY}"))return}catch(e){}}
var ua=navigator.userAgent||"",ios=/iPhone|iPad|iPod/.test(ua)||(navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1),and=/Android/.test(ua),kakao=/KAKAOTALK/i.test(ua);
var how=ios?"설정 → 일반 → 소프트웨어 업데이트에서 "+(/iPhone/.test(ua)?"iOS":"iPadOS")+"를 16.4 이상으로 올려 주세요.":and?(/SamsungBrowser/.test(ua)?"Play 스토어에서 ‘삼성 인터넷’을 업데이트해 주세요.":"Play 스토어에서 ‘Chrome’과 ‘Android System WebView’를 업데이트해 주세요."):"크롬이나 엣지를 최신으로 업데이트해 주세요.";
var font="word-break:keep-all;font-family:-apple-system,'Apple SD Gothic Neo','Malgun Gothic',sans-serif";
var show=function(){
if(document.getElementById("${OLD_BROWSER_ID}"))return;
var w=document.createElement("div");w.id="${OLD_BROWSER_ID}";w.setAttribute("data-kind",hard?"blocked":"tint");w.setAttribute("aria-label","인터넷 앱 업데이트 안내");
var add=function(tag,text,css){var e=document.createElement(tag);e.appendChild(document.createTextNode(text));e.style.cssText=css;w.appendChild(e);return e};
var btn="font-size:17px;padding:12px 20px;border:1px solid #c5cad1;border-radius:12px;background:#fff;color:#1b1f24",b;
if(hard){
w.setAttribute("role","alertdialog");
w.style.cssText="position:fixed;left:0;top:0;right:0;bottom:0;z-index:99999;background:#fff;color:#1b1f24;overflow:auto;padding:48px 24px;font-size:18px;line-height:1.6;"+font;
add("h1","인터넷 앱이 오래되어 화면이 열리지 않을 수 있습니다","font-size:24px;line-height:1.35;font-weight:800;margin:0 0 16px");
add("p",how,"margin:0 0 12px;font-weight:700");
if(kakao&&and)add("p","카카오톡에서 여셨다면 오른쪽 위(또는 아래) 메뉴 → ‘다른 브라우저로 열기’도 해 보세요.","margin:0 0 12px");
add("p","업데이트가 안 되는 기기면 다른 휴대폰이나 컴퓨터로 열고, 급하면 회사로 전화해 주세요.","margin:0 0 24px");
b=add("button","그래도 계속 보기",btn);
}else{
w.setAttribute("role","status");
w.style.cssText="position:fixed;left:12px;right:12px;bottom:12px;z-index:99999;background:#fff;color:#1b1f24;border:1px solid #c5cad1;border-radius:14px;padding:14px 16px;font-size:16px;line-height:1.5;"+font;
add("p","인터넷 앱이 오래되어 색이나 배치가 조금 다르게 보일 수 있습니다. "+how,"margin:0 0 10px");
b=add("button","알겠습니다","font-size:16px;padding:9px 16px;border:1px solid #c5cad1;border-radius:10px;background:#fff;color:#1b1f24");
}
b.onclick=function(){if(!hard){try{localStorage.setItem("${OLD_BROWSER_KEY}","1")}catch(e){}}w.parentNode&&w.parentNode.removeChild(w)};
document.body.appendChild(w)};
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",show);else show();
}catch(e){}})();`;
