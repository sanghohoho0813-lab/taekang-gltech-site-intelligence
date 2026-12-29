/**
 * 오래된 브라우저 안내 (D-108) — 앱이 아예 열리지 않는 휴대폰에서 흰 화면 대신 무엇을 하면 되는지 알린다.
 * 앱 파일은 iOS 16.4 · 크롬 111 이상용으로 만들어진다(Next 16 · Tailwind 4 기준). 그보다 오래되면 앱 스크립트를 읽지 못해
 * 앱 안에서는 안내할 방법이 없으므로, <body> 맨 앞에 옛 문법만 쓴 작은 스크립트를 둔다.
 * 판정은 기종 이름이 아니라 기능으로 한다: ① 앱 스크립트가 쓰는 정규식 문법(iOS 16.4) ② 화면 색 계산(크롬 111 · iOS 16.2).
 */
export const OLD_BROWSER_ID = "old-browser";

export const OLD_BROWSER_SCRIPT = `(function(){try{
var js=true,css=true;
try{new RegExp("(?<!a)b")}catch(e){js=false}
try{css=!!(window.CSS&&CSS.supports&&CSS.supports("color","color-mix(in srgb, red, blue)"))}catch(e){css=false}
if(js&&css)return;
var ua=navigator.userAgent||"",ios=/iPhone|iPad|iPod/.test(ua),and=/Android/.test(ua),kakao=/KAKAOTALK/i.test(ua);
var how=ios?"설정 → 일반 → 소프트웨어 업데이트에서 iOS를 16.4 이상으로 올려 주세요.":and?(/SamsungBrowser/.test(ua)?"Play 스토어에서 ‘삼성 인터넷’을 업데이트해 주세요.":"Play 스토어에서 ‘Chrome’과 ‘Android System WebView’를 업데이트해 주세요."):"크롬이나 엣지를 최신으로 업데이트해 주세요.";
var show=function(){
if(document.getElementById("${OLD_BROWSER_ID}"))return;
var w=document.createElement("div");w.id="${OLD_BROWSER_ID}";w.setAttribute("role","alertdialog");w.setAttribute("aria-label","인터넷 앱 업데이트 안내");
w.style.cssText="position:fixed;left:0;top:0;right:0;bottom:0;z-index:99999;background:#fff;color:#1b1f24;overflow:auto;padding:48px 24px;font-size:18px;line-height:1.6;word-break:keep-all;font-family:-apple-system,'Apple SD Gothic Neo','Malgun Gothic',sans-serif";
var add=function(tag,text,css){var e=document.createElement(tag);e.appendChild(document.createTextNode(text));e.style.cssText=css;w.appendChild(e);return e};
add("h1","인터넷 앱이 오래되어 화면이 열리지 않을 수 있습니다","font-size:24px;line-height:1.35;font-weight:800;margin:0 0 16px");
add("p",how,"margin:0 0 12px;font-weight:700");
if(kakao)add("p","카카오톡에서 여셨다면 오른쪽 위(또는 아래) 메뉴 → ‘다른 브라우저로 열기’도 해 보세요.","margin:0 0 12px");
add("p","업데이트가 안 되는 휴대폰이면 다른 휴대폰이나 컴퓨터로 열고, 급하면 회사로 전화해 주세요.","margin:0 0 24px");
var b=add("button","그래도 계속 보기","font-size:17px;padding:12px 20px;border:1px solid #c5cad1;border-radius:12px;background:#fff;color:#1b1f24");
b.onclick=function(){w.parentNode&&w.parentNode.removeChild(w)};
document.body.appendChild(w)};
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",show);else show();
}catch(e){}})();`;
