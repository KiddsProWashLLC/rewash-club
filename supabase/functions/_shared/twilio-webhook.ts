const bytes=(value:string)=>new TextEncoder().encode(value);
const base64=(buffer:ArrayBuffer)=>btoa(String.fromCharCode(...new Uint8Array(buffer)));
const safeEqual=(a:string,b:string)=>{if(a.length!==b.length)return false;let result=0;for(let i=0;i<a.length;i++)result|=a.charCodeAt(i)^b.charCodeAt(i);return result===0};
export async function validateTwilioWebhook(req:Request,form:URLSearchParams){
 const signature=req.headers.get("X-Twilio-Signature")||"",token=Deno.env.get("TWILIO_AUTH_TOKEN")||"";if(!signature||!token)return false;
 const configured=(Deno.env.get("TWILIO_WEBHOOK_BASE_URL")||"").replace(/\/$/,"");const requestUrl=configured?`${configured}/${new URL(req.url).pathname.split("/").pop()}`:req.url;
 const names=[...new Set([...form.keys()])].sort(),payload=requestUrl+names.map(k=>`${k}${form.get(k)||""}`).join("");
 const key=await crypto.subtle.importKey("raw",bytes(token),{name:"HMAC",hash:"SHA-1"},false,["sign"]),digest=await crypto.subtle.sign("HMAC",key,bytes(payload));return safeEqual(signature,base64(digest));
}
