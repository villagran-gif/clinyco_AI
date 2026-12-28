import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { ControlError, controlKey } from '../conversation/control.js';
import { runModelBooking } from '../conversation/model-booking.js';
import { conversationContext, parseConversationDecision, applyConversationFacts, recentConversationHistory } from '../conversation/model-conversation.js';
import { createInboundBursts, mergeBurstHistory } from '../conversation/inbound-burst.js';
import { appointmentStatusIntent, recoverAppointmentCriteria } from '../conversation/appointment-check.js';
const source=await readFile(new URL('../server.js',import.meta.url),'utf8');
const sendSource=source.slice(source.indexOf('async function sendManagedReply('),source.indexOf('\nfunction resJsonSkip('));
const handlerSource=source.slice(source.indexOf('const handleInboundWebhook ='),source.indexOf('\nfunction requireChatwootBearer('));
function outbound({audio=false,pauseDuring=''}={}) {
  let active=true, sent=[], history=[];
  const state={system:{aiEnabled:true,botMessagesSent:0}};
  const check=async()=>{if(!active)throw new ControlError('human_control_or_stale_plan')};
  const context={console,ControlError,calculateHumanDelay:()=>0,sleep:async()=>{},getConversationState:()=>state,
    antoniaControl:{assertActive:check,send:async(k,r,kind,fn)=>{await check();const result=await fn();return result}},
    resJsonSkip:reason=>({ok:true,skipped:reason}),isStillLatestUserMessage:()=>true,
    appendAntoniaIntroduction:(s,r)=>r,splitAntoniaReplyBubbles:r=>r.split('[[MSG]]'),
    shouldSuppressOutboundReply:()=>false,ANTONIA_AUDIO_ENABLED:audio,wantsAudioReply:()=>true,
    generateAntoniaAudio:async()=>{if(pauseDuring==='generation')active=false;return new Uint8Array()},
    sendChatwootReply:async()=>{sent.push('intro');if(pauseDuring==='intro')active=false;return {messageId:1}},
    sendChatwootAttachment:async()=>{sent.push('attachment');return {messageId:2}},
    sendConversationReply:async(a,c,text)=>{sent.push(text);if(pauseDuring==='first')active=false;return {messageId:sent.length}},
    addToHistory:(c,r,text)=>history.push(text),rememberOutboundReply:()=>{},maybeSyncPrivateLeadNote:async()=>{},maybeSyncConversationLabels:async()=>{},
    botMessageLimitReached:()=>false,persistConversationMessage:async()=>{},saveConversationEvent:async()=>{},persistConversationSnapshot:async()=>{},
  };
  const send=vm.runInNewContext(sendSource+'\nsendManagedReply',context);
  return {sent,history,run:()=>send({conversationId:'cw:123',reply:'first[[MSG]]second',kind:'test',state,info:{transport:'chatwoot',controlKey:['162472','cw:123'],controlRevision:0}})};
}
test('actual sendManagedReply stops between text bubbles and records only the accepted text',async()=>{
  const f=outbound({pauseDuring:'first'}); const result=await f.run();
  assert.deepEqual(f.sent,['first']);assert.deepEqual(f.history,['first']);assert.equal(result.reply,'first');
});
test('actual audio path checks authority after generation and between intro and attachment',async()=>{
  for(const pauseDuring of ['generation','intro']) {
    const f=outbound({audio:true,pauseDuring});assert.match((await f.run()).skipped,/human_control/);
    assert.deepEqual(f.sent,pauseDuring==='generation'?[]:['intro']);assert.deepEqual(f.history,[]);
  }
});
function inbound({mode='human_active',createdAt='2026-09-13T20:05:00Z',resumedAt=null,userText='Explícame la recuperación',decision={action:'conversation',patientSubject:'self',reply:'La recuperación depende de la evaluación.',facts:[]}, booking={},bursts=createInboundBursts(),onModel=()=>{},rejectStale=false}={}) {
  const state={system:{aiEnabled:false,humanTakenOver:true,botMessagesSent:0},preevaluation:{awaiting:'weight',active:true},melania:{active:true},booking,identity:{savedDataShown:true},contactDraft:{},dealDraft:{}};
  const messages=[{role:'user',content:'Quiero información sobre conversión'},{role:'assistant',content:'El equipo ya explicó los requisitos.'}];
  let modelInput,history=[],sent=0,searches=0,changes=[];
  const control={mode,revision:2,resumed_at:resumedAt,pending:[]};
  const info={appId:'162472',conversationId:'cw:123',userText,eventType:'conversation:message',authorType:'user',messageId:'999',sourceType:'chatwoot',rawMessage:{created_at:createdAt}};
  const context={console,process:{env:{}},ControlError,controlKey,MAX_HISTORY_MESSAGES:60,
    conversationContext,parseConversationDecision,applyConversationFacts,recentConversationHistory,dbEnabled:()=>true,calculateLeadScore:()=>0,
    runModelBooking,requestedExam:()=>null,examFollowup:()=>false,isEndoscopyBooking:()=>false,upsertConversationState:async()=>{},
    runMedinetAntonia:async()=>{searches++;return {available_slots:[],patient_reply:'No hay cupos publicados'}},
    extractConversationInfo:()=>info,safeJson:()=>'',antoniaControl:{read:async()=>control,assertActive:async()=>control,change:async(k,v)=>{changes.push(v);return control}},
    hydrateConversationCache:async()=>{},getConversationState:()=>state,updateIdentityChannelContext:()=>{},
    persistConversationSnapshot:async()=>{},insertConversationMessage:async x=>messages.push({role:x.role,content:x.content}),
    acquireConversationLock:()=>({ready:Promise.resolve(),release(){}}),
    getConversationRecord:async()=>({state_json:state}),mergeConversationState:(a,b)=>({...a,...b}),
    getRecentCompleteConversationHistory:async()=>messages,conversationHistory:{set:(id,m)=>history=m},
    clearSoftHandoffState:s=>{s.system.aiEnabled=true;s.system.humanTakenOver=false},
    isRecentOutboundEcho:()=>false,resumeSoftHandoffIfAllowed:()=>false,botMessageLimitReached:()=>false,
    claimInboundUserMessage:async x=>{messages.push({role:'user',content:x.content});return true},
    buildOpenAISystemPrompt:()=>'',buildStateSummary:()=>'',getHistory:()=>history,
    askAntoniaAI:async x=>{modelInput=x;onModel();return typeof decision === 'string' ? decision : JSON.stringify(decision)},
    guardOpenAiSchedulingClaims:r=>({reply:r}),sendManagedReply:async args=>{if(rejectStale)return {ok:true,skipped:'stale_message_after_delay'};sent++;return {ok:true,reply:args.reply}},
    inboundBursts:bursts,mergeBurstHistory,resJsonSkip:reason=>({ok:true,skipped:reason}),
    reviewErrorCode:()=>'',existingAppointmentCheck:async()=>null,
  };
  const handler=vm.runInNewContext(handlerSource+'\nhandleInboundWebhook',context);
  const response={statusCode:200,status(n){this.statusCode=n;return this},json(body){this.body=body;return body}};
  return {state,messages,response,get modelInput(){return modelInput},get sent(){return sent},get searches(){return searches},changes,run:()=>handler({body:{}},response)};
}
test('R11: actual inbound persists a patient message during pause without calling the model',async()=>{
  const f=inbound();await f.run();assert.equal(f.response.body.skipped,'human_control');
  assert.equal(f.messages.at(-1).content,'Explícame la recuperación');assert.equal(f.modelInput,undefined);
});
test('R25: actual resumed turn loads paused history, clears old interaction and answers only current request',async()=>{
  const f=inbound({mode:'bot_active',resumedAt:'2026-09-13T20:00:00Z'});await f.run();
  assert.equal(f.response.statusCode,200);assert.equal(f.sent,1);
  assert.equal(f.modelInput.history.length,3);assert.equal(f.modelInput.history.at(-1).content,'Explícame la recuperación');
  assert.equal(f.state.preevaluation.awaiting,null);assert.equal(f.state.melania.active,false);
  assert.equal(f.state.system.resumeContextPending,false);
});
test('R25: old patient turn dispatched after resume is preserved without replay',async()=>{
  const f=inbound({mode:'bot_active',createdAt:'2026-09-13T19:00:00Z',resumedAt:'2026-09-13T20:00:00Z'});await f.run();
  assert.equal(f.response.body.skipped,'before_explicit_resume');assert.equal(f.sent,0);assert.equal(f.modelInput,undefined);
});

for (const userText of ['Mi hija como 80', 'Kilos', '&0', 'Quiero que me expliques cómo funciona', '¿Atienden Fonasa?']) {
  test(`retired questionnaires cannot preempt the model: ${userText}`, async () => {
    const f=inbound({mode:'bot_active',userText});
    f.state.system.aiEnabled=true;f.state.system.humanTakenOver=false;
    await f.run();
    assert.equal(f.response.statusCode,200);assert.equal(f.sent,1);
    assert.equal(f.modelInput.history.at(-1).content,userText);
    assert.equal(f.modelInput.structured,true);
  });
}
test('invalid model JSON fails closed without sending a canned questionnaire',async()=>{
  const f=inbound({mode:'bot_active',decision:'not-json'});
  f.state.system.aiEnabled=true;f.state.system.humanTakenOver=false;
  await f.run();assert.equal(f.response.statusCode,500);assert.equal(f.sent,0);
});
test('information during slot confirmation bypasses transactional booking and preserves pending slot',async()=>{
  const f=inbound({mode:'bot_active',userText:'Antes explícame el procedimiento',booking:{awaitingConfirmation:true,chosenSlot:{id:'synthetic'}}});
  f.state.system.aiEnabled=true;f.state.system.humanTakenOver=false;
  await f.run();assert.equal(f.response.statusCode,200);assert.equal(f.sent,1);
  assert.equal(f.state.booking.chosenSlot.id,'synthetic');
});

test('actual handler routes a model booking search to published search without a legacy menu',async()=>{
  const f=inbound({mode:'bot_active',userText:'Busco hora de nutrición',decision:{action:'booking',patientSubject:'self',reply:'Consulta',facts:[],booking:{operation:'search',query:'nutrición'}}});
  f.state.system.aiEnabled=true;f.state.system.humanTakenOver=false;
  await f.run();assert.equal(f.response.statusCode,200);assert.equal(f.searches,1);assert.equal(f.sent,1);
  assert.equal(f.response.body.reply,'No hay cupos publicados');
});
test('actual handler persists human request instead of merely muting a cached snapshot',async()=>{
  const f=inbound({mode:'bot_active',userText:'Quiero hablar con una persona',decision:{action:'human_request',patientSubject:'self',reply:'Queda pendiente atención humana.',facts:[]}});
  f.state.system.aiEnabled=true;f.state.system.humanTakenOver=false;
  await f.run();assert.equal(f.response.statusCode,200);assert.equal(f.changes.length,1);
  assert.equal(f.changes[0].mode,'human_active');assert.equal(f.changes[0].expectedRevision,2);
});

// Several quick messages from the same patient get one reply (message id is 999).
const active=f=>{f.state.system.aiEnabled=true;f.state.system.humanTakenOver=false;return f};
test('burst: a message with a newer one waiting is kept without calling the model',async()=>{
  const bursts=createInboundBursts();bursts.arrived('cw:123','1000');
  const f=active(inbound({mode:'bot_active',bursts,userText:'Hola'}));await f.run();
  assert.equal(f.response.body.skipped,'answered_with_newer_message');
  assert.equal(f.sent,0);assert.equal(f.modelInput,undefined);
  assert.equal(f.messages.at(-1).content,'Hola');
  assert.deepEqual(bursts.take('cw:123').map(t=>t.text),['Hola']);
});
test('burst: the newest message is answered with every pending text and its facts',async()=>{
  const bursts=createInboundBursts();bursts.arrived('cw:123','998');
  bursts.defer('cw:123',{text:'Peso 90 kilos',imageUrls:['https://example.test/a.jpg'],referralContext:null});
  const f=active(inbound({mode:'bot_active',bursts,userText:'¿Me sirve el balón?',decision:{action:'conversation',patientSubject:'self',reply:'Depende de la evaluación.',
    facts:[{field:'weightKg',value:90,subject:'self',evidence:'Peso 90 kilos'}]}}));
  f.messages.push({role:'user',content:'Peso 90 kilos'});await f.run();
  assert.equal(f.sent,1);
  assert.equal(f.modelInput.history.at(-1).content,'Peso 90 kilos\n¿Me sirve el balón?');
  assert.equal(f.modelInput.history.at(-2).role,'assistant');
  assert.equal(f.modelInput.imageUrls.length,1);
  assert.equal(f.state.conversation.facts[0].value,90);
  assert.equal(bursts.superseded('cw:123','1'),false);
});
test('burst: a message arriving while the model thinks drops the partial reply and keeps the text',async()=>{
  const bursts=createInboundBursts();
  const f=active(inbound({mode:'bot_active',bursts,onModel:()=>bursts.arrived('cw:123','1000')}));await f.run();
  assert.equal(f.sent,0);assert.equal(f.response.body.skipped,'answered_with_newer_message');
  assert.equal(bursts.take('cw:123').length,1);
});
test('burst: a reply discarded during the typing delay is returned to the newer turn',async()=>{
  const bursts=createInboundBursts();bursts.arrived('cw:123','1000');
  const f=active(inbound({mode:'bot_active',bursts,rejectStale:true,booking:{modelConfirmation:{presented:true}},onModel:()=>{bursts.finished('cw:123','1000');bursts.arrived('cw:123','1000')}}));
  await f.run();assert.equal(bursts.take('cw:123').length,1);
});
test('burst: asking for a person is honoured even when the patient writes again',async()=>{
  const bursts=createInboundBursts();
  const f=active(inbound({mode:'bot_active',bursts,userText:'Quiero hablar con una persona',onModel:()=>bursts.arrived('cw:123','1000'),
    decision:{action:'human_request',patientSubject:'self',reply:'Queda pendiente atención humana.',facts:[]}}));
  await f.run();assert.equal(f.sent,1);assert.equal(f.changes[0].mode,'human_active');
});
test('burst: the answer to a presented reservation is never merged away',async()=>{
  const bursts=createInboundBursts();bursts.arrived('cw:123','1000');
  const f=active(inbound({mode:'bot_active',bursts,userText:'Sí',booking:{modelConfirmation:{presented:true}},
    decision:{action:'booking',patientSubject:'self',reply:'Reserva',facts:[],booking:{operation:'confirm'}}}));
  await f.run();assert.equal(f.modelInput.history.at(-1).content,'Sí');assert.equal(f.sent,1);
});
test('burst: retries and unordered ids do not supersede, and another chat is unaffected',()=>{
  const b=createInboundBursts();b.arrived('a','10');b.arrived('a','9');b.arrived('a','10');
  assert.equal(b.superseded('a','10'),false);assert.equal(b.superseded('a','9'),true);assert.equal(b.superseded('b','9'),false);
  assert.equal(b.superseded('a',null),false);
  assert.deepEqual(mergeBurstHistory([{role:'user',content:'x'}],['x']),[{role:'user',content:'x'}]);
});

const checkSource=source.slice(source.indexOf('async function existingAppointmentCheck('),source.indexOf('async function loadPublishedAgendaweb()'));
const check=vm.runInNewContext(checkSource+'\nexistingAppointmentCheck',{appointmentStatusIntent,recoverAppointmentCriteria,
  recoverAppointmentProfessional:(t,f)=>f});
test('appointment status: unverified identity is told once and never asked for the RUT',async()=>{
  const state={system:{},identity:{},contactDraft:{}};
  const first=await check({state,userText:'Tengo una cita mañana',history:[]});
  assert.equal(first.status,'identity_not_verified');assert.doesNotMatch(first.reply,/RUT/);
  assert.equal(await check({state,userText:'¿Cuánto cuesta el balón?',history:[]}),null);
  assert.equal(await check({state,userText:'Tengo una cita mañana',history:[]}),null);
});
test('appointment status: changing the subject stops the questions, and each one is limited',async()=>{
  const verified=()=>({system:{},identity:{safeToUseHistoricalContext:true},contactDraft:{c_rut:'11.111.111-1'}});
  const state=verified();
  assert.equal((await check({state,userText:'Tengo una cita',history:[]})).status,'missing_professional');
  assert.equal(await check({state,userText:'¿Cuánto cuesta el balón?',history:[]}),null);
  assert.equal(state.system.appointmentCheck.pending,false);
  const other=verified();
  await check({state:other,userText:'Tengo una cita',history:[]});await check({state:other,userText:'Tengo una cita',history:[]});
  assert.equal(await check({state:other,userText:'Tengo una cita',history:[]}),null);
});
