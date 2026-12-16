const iconBook='<svg viewBox="0 0 100 100" aria-hidden="true"><path d="M22 24q14-7 28 4 14-11 28-4v47q-14-5-28 5-14-10-28-5z" fill="#fff6b0"/><path d="M50 28v48m-21-37q6-2 13 3m-13 10q6-2 13 3m16-13q7-5 13-3m-13 16q7-5 13-3" fill="none"/></svg>';
function picture(b){const shade=['mint','peach','lilac','pink'].includes(b.color)?b.color:'mint';return '<span class="kidcover '+shade+'" aria-hidden="true">'+iconBook+'</span>';}
const hooks=Object.freeze({});
function say(text){
 if(!window.speechSynthesis||!window.SpeechSynthesisUtterance)return false;
 const voice=window.speechSynthesis.getVoices().find(v=>v.localService&&v.lang.toLowerCase().startsWith('en'));
 if(!voice)return false;
 speechSynthesis.cancel();const utterance=new SpeechSynthesisUtterance(text);utterance.voice=voice;utterance.rate=.86;speechSynthesis.speak(utterance);return true;
}
