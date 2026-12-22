// Playwright waits two animation frames before every click to prove that the
// element is still. Check the same conditions in one read and guard the click:
// a press that would reach another element is stopped before the page sees it.
/* global document, window, getComputedStyle */

// Serialized by Playwright. False: let Playwright perform its full checks.
export function armPointer(e) {
  // Inside a frame neither the hit test nor the guard sees what covers the frame.
  if(window!==window.top)return false;
  if(!e.isConnected||e.matches(':disabled,iframe,frame,object,embed')||e.closest('[aria-disabled="true"],[inert]')||getComputedStyle(e).visibility!=='visible')return false;
  if(globalThis.jQuery?.timers?.length||document.getAnimations().some(animation=>animation.playState==='running'&&animation.effect?.target?.contains(e)))return false;
  e.scrollIntoViewIfNeeded?.();
  const box=[...e.getClientRects()].find(rect=>rect.width*rect.height>1);
  if(!box)return false;
  const hit=e.getRootNode().elementFromPoint(box.x+box.width/2,box.y+box.height/2);
  if(!hit||!e.contains(hit)||hit.matches(':disabled,iframe,frame,object,embed'))return false;
  const state={seen:false,hit:false},events=['pointerdown','mousedown','pointerup','mouseup','click','auxclick','dblclick','contextmenu'];
  const guard=event=>{
    if(!event.isTrusted)return;
    // The first event decides: the page may move the element while pressed.
    if(!state.seen){state.seen=true;state.hit=event.composedPath().includes(e);}
    if(!state.hit){event.preventDefault();event.stopImmediatePropagation();}
  };
  for(const name of events)window.addEventListener(name,guard,true);
  window[Symbol.for('cortex.pointer')]=()=>{
    for(const name of events)window.removeEventListener(name,guard,true);
    delete window[Symbol.for('cortex.pointer')];return state;
  };
  return true;
}
export const releasePointer=()=>window[Symbol.for('cortex.pointer')]?.()??null;

// True once the element received the press. False when the page received
// nothing, so the complete Playwright action can still run exactly once.
export async function fastPress(handle,press) {
  if(!await handle.evaluate(armPointer).catch(()=>false))return false;
  let failure;
  try {await press(handle);}catch(error){failure=error;}
  // A navigation can discard the document together with the guard.
  const state=await handle.evaluate(releasePointer).catch(()=>null);
  if(state&&!state.hit)return false;
  if(failure)throw failure;
  return true;
}
