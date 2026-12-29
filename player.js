'use strict'
// Keep playback inside the visible official player. No media proxy or downloads.
function youtubeId(input){
  const url=new URL(input.trim())
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.port)throw Error('Invalid URL')
  const host=url.hostname.replace(/^www\./,'')
  const [,kind,id]=url.pathname.split('/')
  let value
  if(host==='youtu.be')value=kind
  if(['youtube.com','m.youtube.com','music.youtube.com','youtube-nocookie.com'].includes(host)){
    if(kind==='watch')value=url.searchParams.get('v')
    if(['live','embed','shorts'].includes(kind))value=id
  }
  if(!/^[\w-]{11}$/.test(value||''))throw Error('Enter a YouTube video or live stream URL.')
  return value
}
let ytPlayer=null,ytReady=false,ytScript=null,videoRequest=0
let previousLevel=30
function loadYoutubeAPI(){
  if(window.YT?.Player)return Promise.resolve()
  if(ytScript)return ytScript
  ytScript=new Promise((resolve,reject)=>{
    const script=document.createElement('script')
    const fail=()=>{
      clearTimeout(timer)
      script.remove()
      ytScript=null
      reject(Error('YouTube unavailable. Try again later.'))
    }
    const timer=setTimeout(fail,15000)
    window.onYouTubeIframeAPIReady=()=>{clearTimeout(timer);resolve()}
    script.src='https://www.youtube.com/iframe_api'
    script.onerror=fail
    document.head.append(script)
  })
  return ytScript
}
function setLevel(value){
  const n=Math.max(0,Math.min(100,Math.round(Number(value)||0)))
  $('volume').value=n
  $('level').textContent=n?n+'%':'0%'
  $('mute').textContent=n?'Mute':'Unmute'
  if(n)previousLevel=n
  localStorage.royalVolume=String(n)
  if(!ytReady)return
  ytPlayer.setVolume(n)
  if(n)ytPlayer.unMute()
  else ytPlayer.mute()
}
function destroyVideo(){
  ytReady=false
  ytPlayer?.destroy()
  ytPlayer=null
  $('screen').replaceChildren()
}
function stopPlayer(){
  videoRequest++
  destroyVideo()
  $('playerDock').hidden=true
  $('music').classList.remove('on')
  $('playStatus').textContent='Load an embeddable video or live stream.'
}
$('music').onclick=()=>{
  if(!$('playerDock').hidden){stopPlayer();return}
  $('playerDock').hidden=false
  $('music').classList.add('on')
  $('videoURL').focus()
}
$('stopPlayer').onclick=stopPlayer
$('volume').oninput=e=>setLevel(e.target.value)
$('mute').onclick=()=>setLevel(Number($('volume').value)?0:previousLevel)
setLevel(localStorage.royalVolume??30)
$('videoForm').onsubmit=async event=>{
  event.preventDefault()
  const status=$('playStatus')
  let id
  try{id=youtubeId($('videoURL').value)}
  catch(e){status.textContent=e.message;return}
  const token=++videoRequest
  destroyVideo()
  status.textContent='Loading YouTube…'
  try{
    await loadYoutubeAPI()
    if(token!==videoRequest)return
    const mount=document.createElement('div')
    $('screen').append(mount)
    ytPlayer=new YT.Player(mount,{width:'100%',height:205,videoId:id,
      playerVars:{origin:location.origin,playsinline:1,controls:1},
      events:{
        onReady:({target})=>{
          if(token!==videoRequest)return
          ytPlayer=target;ytReady=true
          setLevel($('volume').value)
          status.textContent='Press play in the video to start.'
        },
        onStateChange:e=>{
          if(token===videoRequest&&e.data===1)status.textContent='Playing on YouTube'
          if(token===videoRequest&&e.data===2)status.textContent='Paused'
          if(token===videoRequest&&e.data===0)status.textContent='Ended'
        },
        onError:e=>{
          if(token!==videoRequest)return
          status.textContent=[101,150].includes(e.data)?'The owner disabled embedding.':'YouTube playback unavailable ('+e.data+').'
        }
      }
    })
  }catch(e){if(token===videoRequest)status.textContent=e.message}
}
