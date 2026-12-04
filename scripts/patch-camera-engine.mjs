import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(process.env.FFMPEG_CORE_MT_SOURCE || '/tmp/shanab-coremt/package/dist/esm');
const out = resolve(process.env.FFMPEG_CORE_MT_OUTPUT || resolve(here, '../public/ffmpeg-mt'));
const expected = {
  wasm: ['be2c97605366b78f3f13e21b52e81a55a79e1f29c133b03a68ec187b1a2ec41a', 'f9bf8ea8e92e97d49f2dee4c4dcebaa4541f6ad20b2af0e4c316aefa0ba4a845'],
  js: ['270a2e6ff945e173238610669a3f7132df5f9c52698a9bf708cf5c2ab6bda0de', 'a152e7ab4e569f0ed13e861a0bae953160040777a61da07acc86bf60b438195a'],
  worker: 'f77898d631dc010b45c29c23cb4379c611a7d7b131bf591d08a656bb729a4ca3',
};
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const check = (condition, message) => { if (!condition) throw new Error(`camera core integrity: ${message}`); };
const leb = (bytes, cursor, end = bytes.length) => {
  let value = 0, shift = 0;
  for (let i = 0; i < 5; i++) {
    check(cursor.i < end, 'truncated LEB128');
    const b = bytes[cursor.i++]; value += (b & 127) * 2 ** shift;
    if (!(b & 128)) return value;
    shift += 7;
  }
  throw new Error('camera core integrity: invalid LEB128');
};
const enc = (value) => { const a=[]; do { let b=value&127; value=Math.floor(value/128); if(value)b|=128; a.push(b); } while(value); return Uint8Array.from(a); };
const name = (bytes, cursor, end) => { const n=leb(bytes,cursor,end); check(cursor.i+n<=end,'truncated name'); const s=new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(cursor.i,cursor.i+n)); cursor.i+=n; return s; };

const wasm = new Uint8Array(await readFile(`${root}/ffmpeg-core.wasm`));
check(wasm.byteLength===32718323 && sha(wasm)===expected.wasm[0], 'upstream wasm mismatch');
check([0,97,115,109,1,0,0,0].every((x,i)=>wasm[i]===x),'bad wasm header');
let pos=8, importSection=null;
while(pos<wasm.length){
 const start=pos, id=wasm[pos++], c={i:pos}, size=leb(wasm,c), body=c.i, end=body+size;
 check(end<=wasm.length,'truncated wasm section');
 if(id===2){
  check(!importSection,'duplicate import section'); let q={i:body}; const count=leb(wasm,q,end); let memory=null;
  for(let i=0;i<count;i++){
   const mod=name(wasm,q,end), field=name(wasm,q,end); check(q.i<end,'truncated import'); const kind=wasm[q.i++];
   if(kind===0) leb(wasm,q,end);
   else if(kind===2){
    check(!memory,'multiple imported memories'); const flags=leb(wasm,q,end), minStart=q.i, min=leb(wasm,q,end), minEnd=q.i, max=(flags&1)?leb(wasm,q,end):null;
    check(mod==='a'&&field==='a'&&flags===3&&min===16384&&max===16384,'unexpected memory import');
    memory={start,body,end,size,minStart,minEnd};
   } else throw new Error('camera core integrity: unexpected import kind');
  }
  check(q.i===end&&memory,'unexpected import layout'); importSection=memory;
 }
 pos=end;
}
check(importSection,'missing shared-memory import');
const m=importSection, replacement=enc(2048), bodySize=m.size-(m.minEnd-m.minStart)+replacement.length;
const wasmOut=Buffer.concat([Buffer.from(wasm.subarray(0,m.start)),Buffer.from([2]),Buffer.from(enc(bodySize)),Buffer.from(wasm.subarray(m.body,m.minStart)),Buffer.from(replacement),Buffer.from(wasm.subarray(m.minEnd,m.end)),Buffer.from(wasm.subarray(m.end))]);
check(wasmOut.length===32718322&&sha(wasmOut)===expected.wasm[1],'patched wasm mismatch');
const js=await readFile(`${root}/ffmpeg-core.js`,'utf8');
check(sha(Buffer.from(js))===expected.js[0],'upstream wrapper mismatch');
const needle='var pthreadPoolSize=32;';
check(js.split(needle).length===2,'unexpected pthread pool declaration');
const jsOut=js.replace(needle,'var pthreadPoolSize=4;');
check(sha(Buffer.from(jsOut))===expected.js[1],'patched wrapper mismatch');
const worker=new Uint8Array(await readFile(`${root}/ffmpeg-core.worker.js`));
check(sha(worker)===expected.worker,'worker mismatch');
await mkdir(out,{recursive:true});
await writeFile(`${out}/ffmpeg-core.js`,jsOut);
await writeFile(`${out}/ffmpeg-core.wasm`,wasmOut);
await writeFile(`${out}/ffmpeg-core.worker.js`,worker);
console.log(JSON.stringify({wasm:[wasm.length,wasmOut.length,sha(wasmOut)],js:[Buffer.byteLength(js),Buffer.byteLength(jsOut),sha(Buffer.from(jsOut))],worker:[worker.length,sha(worker)]},null,2));
