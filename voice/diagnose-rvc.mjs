import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { writeFile } from 'node:fs/promises';
const start = Date.now();
try {
  const result = await promisify(execFile)('voice/venv/Scripts/python.exe', ['-u','-X','faulthandler','voice/rvc_convert.py','--input','amiya-speech-2_output.wav','--output','voice/diagnostic.wav','--model','amiya_255e_9690s.pth','--reference','amiya-speech-2_output.wav'], {windowsHide:true,timeout:240000,maxBuffer:2*1024*1024,env:{...process.env,OMP_NUM_THREADS:'2',MKL_NUM_THREADS:'2'}});
  await writeFile('voice/diagnostic.log',result.stdout+'\n'+result.stderr);
  console.log({ok:true,seconds:(Date.now()-start)/1000,output:result.stdout.slice(-500)});
} catch (error) {
  const details = {code:error.code,signal:error.signal,killed:error.killed,seconds:(Date.now()-start)/1000};
  await writeFile('voice/diagnostic.log',JSON.stringify(details)+'\n'+error.stdout+'\n'+error.stderr);
  console.log(details, error.stderr?.slice(-1800));
  process.exitCode=1;
}
