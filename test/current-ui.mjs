import {Script} from "node:vm";
import {JSDOM} from "jsdom";
import assert from "node:assert/strict";
import jpeg from "jpeg-js";
export async function currentUi(origin, organiserPassword) {
 const [html,...scripts] = await Promise.all(["/","/covers.js","/photos.js","/pilot.js"].map(async p => (await fetch(origin+p)).text()));
 const doors=[];
 const pw={Maple:organiserPassword, Olive:"Test-olive-qual-2040", Cedar:"Test-cedar-qual-2040"};
 async function open(id){
  const dom=new JSDOM(html,{url:origin,runScripts:"outside-only"});doors.push(dom);
  const w=dom.window,d=w.document; let cookie="";
  const q=s=>d.querySelector(s), put=(s,v)=>{assert.ok(q(s),s);q(s).value=v};
  w.fetch=async(u,o={})=>{
   const r=await fetch(origin+u,{...o,headers:{...o.headers,origin,cookie}});
   if(r.headers.has("set-cookie")) cookie=r.headers.get("set-cookie").split(";")[0];
   return r;
  };
  w.HTMLDialogElement.prototype.showModal=function(){this.open=true};
  w.HTMLDialogElement.prototype.close=function(){this.open=false};
  scripts.forEach(s=>new Script(s).runInContext(dom.getInternalVMContext()));
  const wait=async(fn,label)=>{for(let i=0;i<240;i++){if(fn())return;await new Promise(r=>setTimeout(r,15))}
   throw Error(label+": "+q("#notice")?.textContent+" / "+(q("#work")?.textContent||"").slice(0,320).replace(/[a-f0-9-]{60,}/g,"<test invite>"))};
  const click=async(a,i)=>{const s='[data-action="'+a+'"]'+(i?'[data-id="'+i+'"]':'');await wait(()=>q(s),a);q(s).click()};
  const submit=s=>{assert.ok(q(s),s);q(s).requestSubmit()};
  const confirm=async(expect="Saved.")=>{
   await wait(()=>q("#approval")?.open,"approval");
   for(const f of d.querySelectorAll("#handoffChecks input")) f.checked=true;
   q("#notice").textContent="";put("#confirm [name=password]",pw[id]);submit("#confirm");
   await wait(()=>!q("#approval").open&&q("#notice").textContent===expect,expect);
  };
  const auth=async(token,password=pw[id])=>{
   await wait(()=>q("#auth"),"authentication");
   if(token){
    await click("join");
    assert.deepEqual([...q("#auth").querySelectorAll("ol input")].map(i=>i.name),["token","id","password"]);
    assert.match(q("#work").textContent,/Set up your family account|set up your family account/);
   }
   put("#auth [name=id]",id);put("#auth [name=password]",password);
   if(token)put("#auth [name=token]",token);
   submit("#auth");
  };
  const signed=()=>wait(()=>q('[data-action="logout"]'),"signed in");
  return {w,d,q,put,wait,click,submit,confirm,auth,signed,copy:()=>q("#work").textContent};
 }
 try{
  const org=await open("Maple");
  await org.wait(()=>org.q("#auth"),"sign-in form");
  assert.match(org.copy(),/not your email address/);
  await org.auth(null,"not-the-password");
  await org.wait(()=>org.q("#notice").textContent==="Check your adult sign-in.","visible invalid-password error");
  assert.ok(org.q("#mobile-nav").hidden);
  await org.auth();await org.signed();
  assert.deepEqual([...org.q("#mobile-nav").querySelectorAll("button")].map(b=>b.textContent),["Find books","My books","My picks","Grown-ups"]);
  assert.equal(org.q("#mobile-nav [aria-current=page]").dataset.action,"shelf");await org.click("adult");await org.wait(()=>org.q("#invite"),"adult organiser panel");
  assert.ok(org.q("#list"),"organiser can add books before inviting");
  assert.equal(org.q("#mobile-nav [aria-current=page]").dataset.action,"adult");
  org.put("#list [name=title]","First book from organiser");
  org.put("#list [name=condition]","Good");
  org.put("#list [name=language]","English");
  org.submit("#list");await org.confirm();
  assert.match(org.copy(),/First book from organiser/);
  assert.match(org.copy(),/The family chooses its own username/);
  const parents={};
  for(const id of ["Olive","Cedar"]){
   assert.ok(!org.q("#invite [name=id]"));
   org.submit("#invite");
   org.put("#confirm [name=password]","wrong-test-confirmation");
   org.submit("#confirm");
   await org.wait(()=>org.q("#confirm-status").textContent.startsWith("Confirmation failed."),"inline confirmation error");
   assert.ok(org.q("#approval").open);
   assert.ok(!org.q("#confirm-submit").disabled);
   await org.confirm("Invitation ready. Nothing was sent.");
   assert.equal(org.d.activeElement.id,"invitation-ready");
   assert.match(org.copy(),/Invitation ready/);
   assert.match(org.copy(),/Nothing is sent for you/);
   const token=org.q("#work code").textContent;
   let shared, copied;
   org.w.navigator.share=async data=>{ shared=data.text; };
   Object.defineProperty(org.w.navigator,"clipboard",{configurable:true,value:{writeText:async text=>{copied=text}}});
   await org.click("share-invite");
   assert.ok(shared.includes("2. Paste this invitation code: "+token));
   assert.ok(shared.includes("3. Choose your own username"));
   assert.ok(shared.includes("4. Open Grown-ups to add your first book."));
   assert.ok(!shared.includes(pw.Maple));
   assert.ok(!org.q(".invite-next a").href.includes(token));
   await org.click("copy-invite");
   assert.equal(copied,shared);
   await org.wait(()=>org.q("#invite-feedback").textContent.startsWith("Copied."),"copy confirmation");
   org.w.navigator.share=undefined;
   copied=undefined;
   await org.click("share-invite");
   assert.equal(copied,shared);
   Object.defineProperty(org.w.navigator,"clipboard",{configurable:true,value:undefined});
   await org.click("copy-invite");
   await org.wait(()=>!org.q("#invite-message").hidden,"manual copy fallback");
   assert.equal(org.q("#invite-message").value,shared);

   const s=parents[id]=await open(id);
   await s.auth(token);await s.signed();
   if(id==="Cedar"){
    const other=await open(id);await other.auth(token);
    await other.wait(()=>other.q("#notice").textContent.startsWith("Invitation unavailable."),"second redemption rejected");
   }
   assert.match(s.copy(),/First book from organiser/);
   await s.click("adult");await s.wait(()=>s.q("#list"),"listing form");
   assert.match(s.copy(),/The other grown-up also has to say yes/);
   assert.ok(!s.q("#invite"),"family cannot invite");
   const photoPicker=s.q("#choose-photos");
   assert.ok(photoPicker.multiple && s.q('input[capture]'),"multi picker and camera");
   if(id==="Olive"){
    const img=jpeg.encode({width:2,height:2,data:Buffer.alloc(16,160)}).data.toString("base64");
    s.w.resizePhoto=async()=>img;
    Object.defineProperty(photoPicker,"files",{value:["Cover","Spine"].map(i=>new s.w.File([i],i+".jpg",{type:"image/jpeg"}))});
    photoPicker.dispatchEvent(new s.w.Event("change",{bubbles:true}));
    await s.wait(()=>s.q('[data-photo-label="1"]'),"two photos");
    s.put('[data-photo-label="1"]',"Spine wear");
    s.q('[data-photo-label="1"]').dispatchEvent(new s.w.Event("input",{bubbles:true}));
   }
   s.put("#list [name=title]",id+" QA book");
   s.put("#list [name=condition]","Good");s.put("#list [name=language]","English");
   s.submit("#list");await s.confirm();await s.wait(()=>s.q('[data-action="edit-book"]'),"new listing");
   s.book=s.q('[data-action="edit-book"]').dataset.id;
   if(id==="Olive"){
    await s.click("edit-book",s.book);
    assert.equal(s.q('[data-photo-label="1"]').value,"Spine wear");
   }
  }
  const {Olive:a,Cedar:b}=parents;
  await a.click("shelf");await a.click("look",b.book);await a.click("choose");await a.click("give",a.book);
  assert.match(a.copy(),/Your pick has not been sent/);
  await a.click("adult");await a.click("offer");await a.confirm();
  await b.click("shelf");await b.click("picks");await b.click("incoming");await b.click("accept");await b.confirm();
  await org.click("shelf");await org.wait(()=>!org.q("#invite"),"organiser shelf");await org.click("adult");await org.click("handoff");await org.confirm();
  await a.click("shelf");await a.click("picks");await a.wait(()=>a.copy().includes("You traded books!"),"child completion state");
  await b.click("delete");await b.confirm();await b.wait(()=>b.q("#auth"),"account deleted");
  await a.click("logout");await a.wait(()=>a.q("#auth"),"sign out");
  console.log("UI QA: sign-in errors, organiser invitations, one-time redemption, family listings and photo labels, child request, both adult approvals, supervised handoff, account deletion and sign-out passed.");
 }finally{doors.forEach(d=>d.window.close())}
}
