// Adapted from Cortex Browser MCP 0.1.0 (local archive); no second MCP runtime.
export const short = (s, max = 120) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
export function permitted(url, origins) {
  try { const u = new URL(url); return ['http:', 'https:'].includes(u.protocol) && !u.username && !u.password && origins.includes(u.origin); }
  catch { return false; }
}
export const sensitive = text => /\b(elimina(?:re|zione)?|cancella(?:re|zione)?|rimuov(?:i|ere)|rimozione|svuota(?:re)?|invia(?:re)?|paga(?:re)?|approva(?:re)?|pubblica(?:re)?|delete|remove|send|pay|approve|publish)\b/i.test(text);
export const result = (body, isError = false) => ({content:[{type:'text',text:JSON.stringify(body)}],structuredContent:body,...(isError?{isError:true}:{})});
export function safeUrl(value) {
  try { const u = new URL(value); return short(`${u.origin}${u.pathname}`, 180); }
  catch { return ''; }
}
export function redact(value) {
  const text=String(value??'');
  if(/^\s*[\[{]/.test(text)) {
    try {return JSON.stringify(redactData(JSON.parse(text)));}catch{/* Fall back for prefixed or truncated console text. */}
  }
  return redactPairs(text
    // Header values can include schemes, spaces and multiple cookie pairs.
    .replace(/\b((?:proxy-)?authorization|(?:set-)?cookie)\b["']?\s*[:=]\s*[^\r\n]*/gi, '$1=[redacted]'));
}
function redactPairs(text) {
  return text
    .replace(/https?:\/\/[^\s<>"']+/gi, value => safeUrl(value))
    .replace(/\b(?:Bearer\s+)[^\s,;]+/gi, 'Bearer [redacted]')
    .replace(/\b(password|passwd|pwd|secret|token|access_token|refresh_token|api[ _-]?key|session(?:id)?|phpsessid)\b["']?\s*[:=]\s*(?:"(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$)|[^\s,;}\]]+)/gi, '$1=[redacted]');
}
// Text a user reads on the page. "Cookie: preferenze salvate" is content: only
// values shaped like a credential are hidden, never the rest of the sentence.
export function redactVisible(value) {
  const text=String(value??'');
  if(/^\s*[[{]/.test(text))return redact(text);
  return redactPairs(text
    .replace(/\b((?:proxy-)?authorization)\b["']?\s*[:=]\s*(?:basic|bearer|digest|negotiate|token)\s+[^\s,;]+/gi,'$1=[redacted]')
    .replace(/\b((?:set-)?cookie)\b["']?\s*[:=]\s*[^\s;=]+=[^\s;]*(?:;\s*[^\s;=]+=[^\s;]*)*/gi,'$1=[redacted]'));
}
// A label ending in ":" in the previous cell hides a value as it would on one
// line, except for an ordinary "Session: Morning" or "Token: 1200",
// not shaped like an identifier. JSON is only rewritten.
function redactLabelled(value,label='',gap=false) {
  // The separator can open the cell of the value: "Password", ": abc".
  const lead=value.match(/^\s*([:=])\s*(?=\S)/);
  if(lead&&label&&!gap&&!/[:=]$/.test(label)) {
    const rest=value.slice(lead[0].length),safe=redactLabelled(rest,label+lead[1]);
    return safe===rest?redactVisible(value):`${lead[1]} ${safe}`;
  }
  const own=redactVisible(value),marks=text=>text.split('[redacted]').length;
  // The next label is not the value of this one.
  if(!own||(gap?/:$/:/^\p{L}[\p{L} ._-]*:$/u).test(own)||!/[:=]$/.test(label)||/^\W*token\s*[:=]$/i.test(label)&&!/\d{9}/.test(value)&&/^\s*(\d[\d.,' ]{0,14}(%|[€$£]| \p{L}{1,5})?|\p{Lu}{2,6})\s*$/u.test(value)||/\bsession\s*[:=]$/i.test(label)&&!/(?=\S*\d)(?=\S*[a-z])\S{6,}|\S{16,}|\d{6,}/i.test(value))return own;
  // What is hidden already must not make the rest look clean.
  const plain=value.split('[redacted]').join('x');
  return marks(redactVisible(`${label} ${plain}`))>marks(redactVisible(label))+marks(redactVisible(plain))-1?'[redacted]':own;
}
// The cells of a row stay apart, but each one knows the label before it.
export function redactRow(row,label) {
  let gap=false;
  return row.split('\t').map(cell=>{
    const own=redactLabelled(cell,label,gap);
    // The separator can have a cell of its own.
    if(/^[:=]$/.test(cell)&&!gap)label=`${label??''}${cell}`;else if(cell)label=cell;gap=!cell;
    return own;
  }).join('\t');
}
const secretKey=/(?:password|passwd|pwd|secret|token|api[ _-]?key|authorization|cookie|session(?:[_-]?id)?|csrf|xsrf|private[_-]?key|credentials?|otp)(?:$|[.\[\]_-])/i;
// Values here are detached JSON/browser-serializer data, never live page objects.
export function redactData(value) {
  if(typeof value==='string')return redact(value);
  if(Array.isArray(value))return value.map(redactData);
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,item])=>[redact(key),secretKey.test(key)?'[redacted]':redactData(item)]));
  return value;
}
export function errorInfo(e) {
  // Never forward Playwright messages: call logs can contain fill values and URLs.
  const message=String(e?.message || '');
  const safeMessage=e?.cortexMessage || (/Executable doesn't exist/i.test(message) ? 'Chromium non installato per questa versione di Playwright. Dalla cartella Cortex eseguire npm run browser:install, poi riavviare il server MCP.'
    : /Chromium sandboxing failed|No usable sandbox|Failed to move to new namespace|SUID sandbox helper|Running as root without --no-sandbox/i.test(message) ? 'Sandbox Chromium non disponibile. Su Linux usare un utente non root e configurare il sandbox helper o il profilo AppArmor; vedere docs/security.md. Cortex mantiene la sandbox abilitata.'
    : e?.name==='TimeoutError' ? 'Timeout dello step; verificare stato e target con cortex_debug.'
    : /Malformed value|Cannot type text into input\[type=number\]/i.test(message) ? 'Valore non valido per il tipo di campo: date aaaa-mm-gg, ore hh:mm, numeri con il punto decimale.'
    : /strict mode violation/i.test(message) ? 'Target ambiguo: usare withinRow o un selettore univoco.'
    : /executable|browserType.launch|browser.*closed/i.test(message) ? 'Browser non disponibile; verificare eseguibile e sessione.'
    : /interrupted by another navigation/i.test(message) ? 'Navigazione interrotta da un altro caricamento; riaprire la pagina.'
    : /net::|ERR_/i.test(message) ? 'Navigazione o richiesta di rete fallita; consultare cortex_debug.'
    : 'Operazione fallita; usare cortex_debug o un peek mirato.');
  return {kind:short(e?.name || 'Error',40),message:safeMessage};
}
export function fail(message) { const error = new Error(message); error.cortexMessage = message; return error; }

// One validator for the engine and the session envelope: identical diagnostics
// must precede actions regardless of whether sessionId is supplied.
export function validateCortexArguments(value,spec,location='arguments') {
  if(spec.type==='object') {
    if(!value||typeof value!=='object'||Array.isArray(value))throw fail(`Argomenti non validi: ${location}; atteso object.`);
    // Only schema-owned names enter diagnostics, never unknown caller keys or values.
    if(Object.keys(value).some(key=>!Object.hasOwn(spec.properties,key))) {
      const hint=location==='arguments'?'rimuovere i campi non dichiarati nello schema del tool':`campi ammessi: ${Object.keys(spec.properties).join(', ')}`;
      throw fail(`Parametro non supportato: ${location}; ${hint}.`);
    }
    for(const key of spec.required||[])if(!Object.hasOwn(value,key))throw fail(`Parametro obbligatorio mancante: ${location}.${key}.`);
    for(const [key,item] of Object.entries(value))validateCortexArguments(item,spec.properties[key],`${location}.${key}`);
  } else if(spec.type==='array') {
    if(!Array.isArray(value)||value.length<(spec.minItems??0)||value.length>(spec.maxItems??Infinity))throw fail(`Numero elementi fuori limite: ${location}; atteso array con ${spec.minItems??0}..${spec.maxItems??'senza limite'} elementi.`);
    for(const [index,item] of value.entries()) {
      try {validateCortexArguments(item,spec.items,`${location}[${index}]`);}
      catch(error) {error.cortexFailedAt=index+1;throw error;}
    }
  } else {
    if(spec.type==='integer'?!Number.isInteger(value):spec.type==='number'?!Number.isFinite(value):typeof value!==spec.type)throw fail(`Tipo parametro non valido: ${location}; atteso ${spec.type}.`);
    if(spec.minLength!==undefined&&value.length<spec.minLength||spec.maxLength!==undefined&&value.length>spec.maxLength)throw fail(`Lunghezza parametro non valida: ${location}; ${spec.minLength??0}..${spec.maxLength??'senza limite'} caratteri.`);
    if(spec.minimum!==undefined&&value<spec.minimum||spec.maximum!==undefined&&value>spec.maximum)throw fail(`Parametro fuori intervallo: ${location} (${spec.minimum??'-'}..${spec.maximum??'+'}).`);
    if(spec.enum&&!spec.enum.includes(value))throw fail(`Valore parametro non supportato: ${location}; ammessi: ${spec.enum.join(', ')}.`);
    if(spec.pattern&&!new RegExp(spec.pattern).test(value))throw fail(`Formato parametro non valido: ${location}; formato richiesto ${spec.pattern}.`);
  }
}
