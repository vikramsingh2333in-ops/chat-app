const socket = io();

// UI Elements
const chatBox = document.getElementById("chatBox");
const msgInput = document.getElementById("msgInput");
const typingBox = document.getElementById("typingBox");
const userList = document.getElementById("userList");
const popup = document.getElementById("incomingCallPopup");
const callText = document.getElementById("callText");
const callView = document.getElementById("callView");
const localVideo = document.getElementById("localVideo");
const remoteVideo = document.getElementById("remoteVideo");
const userAvatar = document.getElementById("userAvatar");
const userName = document.getElementById("userName");
const selectedUser = document.getElementById("selectedUser");
const callTimer = document.getElementById("callTimer");
const muteBtn = document.getElementById("muteBtn");
const videoBtn = document.getElementById("videoBtn");

// App state
let username = "";
while (!username.trim()) {
  username = prompt("Enter your name:") || "";
}

// Set user info in UI
userName.textContent = username;
userAvatar.textContent = username.charAt(0).toUpperCase();

socket.emit("newUser", username);

let targetUser = null;
let targetUserName = null;
let localStream = null;
let peerConnection = null;
let incomingOffer = null;
let callFromId = null;
let callType = null;
let callStartTime = null;
let callTimerInterval = null;
let isMuted = false;
let isVideoEnabled = true;
let isInCall = false;
let messageHistory = {};

// STUN server configuration for WebRTC
const configuration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun3.l.google.com:19302' }
  ],
  iceCandidatePoolSize: 10
};

// Check if browser supports WebRTC
function hasUserMedia() {
  return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
}

// Check if browser supports RTCPeerConnection
function hasRTCPeerConnection() {
  return !!(window.RTCPeerConnection || window.mozRTCPeerConnection || window.webkitRTCPeerConnection);
}

// Initialize the app with capability checks
function initializeApp() {
  if (!hasUserMedia()) {
    alert("Your browser doesn't support getUserMedia API");
    return;
  }

  if (!hasRTCPeerConnection()) {
    alert("Your browser doesn't support WebRTC");
    return;
  }
}

// Call this when the page loads
initializeApp();

// --- Chat Logic ---
document.getElementById("sendBtn").addEventListener("click", sendMessage);
msgInput.addEventListener("keypress", (e) => {
  if (e.key === "Enter") sendMessage();
});

function sendMessage() {
  if (msgInput.value.trim() !== "") {
    if (targetUser) {
      socket.emit("chatMessage", { 
        user: username, 
        text: msgInput.value,
        to: targetUser 
      });
    } else {
      socket.emit("chatMessage", { 
        user: username, 
        text: msgInput.value
      });
    }
    
    // Don't add to UI here - wait for server confirmation to avoid duplicates
    msgInput.value = "";
  }
}

msgInput.addEventListener("input", () => {
  if (targetUser) {
    socket.emit("typing", { user: username, to: targetUser });
  }
});

function addMessageToUI(user, text, isSent = false, messageId = null) {
  if (messageId && messageHistory[messageId]) {
    return;
  }
  
  if (messageId) {
    messageHistory[messageId] = true;
  }
  
  const messageDiv = document.createElement("div");
  messageDiv.className = `message ${isSent ? 'sent' : 'received'}`;
  
  const senderDiv = document.createElement("div");
  senderDiv.className = "message-sender";
  senderDiv.textContent = user;
  
  const bubbleDiv = document.createElement("div");
  bubbleDiv.className = "message-bubble";
  bubbleDiv.textContent = text;
  
  messageDiv.appendChild(senderDiv);
  messageDiv.appendChild(bubbleDiv);
  chatBox.appendChild(messageDiv);
  
  chatBox.scrollTop = chatBox.scrollHeight;
}

socket.on("message", (data) => {
  // Only display message if it's not from current user OR if it's marked as own message
  if (data.from !== socket.id || data.isOwnMessage) {
    addMessageToUI(data.user, data.text, data.isOwnMessage, data.id);
  }
});

socket.on("showTyping", (data) => {
  if (data.from === targetUser) {
    typingBox.innerText = `${data.user} is typing...`;
    setTimeout(() => { typingBox.innerText = ""; }, 2000);
  }
});

socket.on("onlineUsers", (users) => {
  userList.innerHTML = "";
  for (const [id, name] of Object.entries(users)) {
    if (socket.id !== id) {
      const li = document.createElement("li");
      li.className = "user-item";
      li.innerHTML = `
        <div class="user-item-avatar">${name.charAt(0).toUpperCase()}</div>
        <div class="user-name">${name}</div>
      `;
      li.onclick = () => {
        document.querySelectorAll('.user-item').forEach(item => {
          item.classList.remove('active');
        });
        
        li.classList.add('active');
        
        targetUser = id;
        targetUserName = name;
        selectedUser.textContent = `Chat with ${name}`;
        
        chatBox.innerHTML = "";
        typingBox.innerText = "";
      };
      userList.appendChild(li);
    }
  }
});

// --- Call UI Management ---
function showCallView() {
  callView.classList.remove("hidden");
  startCallTimer();
  isInCall = true;
}

function hideCallView() {
  callView.classList.add("hidden");
  popup.classList.add("hidden");
  stopCallTimer();
  isInCall = false;
}

function startCallTimer() {
  callStartTime = new Date();
  callTimer.classList.remove("hidden");
  
  callTimerInterval = setInterval(() => {
    const now = new Date();
    const elapsed = new Date(now - callStartTime);
    const minutes = elapsed.getMinutes().toString().padStart(2, '0');
    const seconds = elapsed.getSeconds().toString().padStart(2, '0');
    callTimer.textContent = `${minutes}:${seconds}`;
  }, 1000);
}

function stopCallTimer() {
  if (callTimerInterval) {
    clearInterval(callTimerInterval);
    callTimerInterval = null;
  }
  callTimer.classList.add("hidden");
}

// --- WebRTC Core Functions ---
function createPeerConnection() {
  try {
    const RTCPeerConnection = window.RTCPeerConnection || window.mozRTCPeerConnection || window.webkitRTCPeerConnection;
    peerConnection = new RTCPeerConnection(configuration);

    peerConnection.onicecandidate = (event) => {
      if (event.candidate) {
        socket.emit("iceCandidate", { 
          to: targetUser || callFromId, 
          candidate: event.candidate 
        });
      }
    };

    peerConnection.onconnectionstatechange = (event) => {
      console.log("Connection state changed:", peerConnection.connectionState);
    };

    peerConnection.ontrack = (event) => {
      console.log("Received remote track");
      remoteVideo.srcObject = event.streams[0];
      
      // Create hidden audio element for better audio handling
      const audioElement = document.createElement('audio');
      audioElement.srcObject = event.streams[0];
      audioElement.autoplay = true;
      audioElement.style.display = 'none';
      document.body.appendChild(audioElement);
    };

    if (localStream) {
      localStream.getTracks().forEach(track => {
        peerConnection.addTrack(track, localStream);
      });
    }
  } catch (error) {
    console.error("Error creating peer connection:", error);
    alert("Error creating peer connection: " + error.message);
  }
}

// Audio settings improve karte hain
function setupAudioSettings() {
  if (localStream) {
    const audioTracks = localStream.getAudioTracks();
    if (audioTracks.length > 0) {
      const constraints = {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
        sampleRate: 48000,
        sampleSize: 16
      };
      
      audioTracks[0].applyConstraints(constraints)
        .then(() => console.log("Audio constraints applied"))
        .catch(e => console.log("Audio constraints error:", e));
    }
  }
}

// 2. Start a call - FIXED VERSION
async function startCall(type) {
  if (!targetUser) {
    return alert("Please select a user first!");
  }
  
  try {
    callType = type;
    
    // Cleanup any existing streams first
    if (localStream) {
      localStream.getTracks().forEach(track => track.stop());
    }
    
    // Request camera and microphone access with proper error handling
    try {
      localStream = await navigator.mediaDevices.getUserMedia({ 
        video: type === 'video', 
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      });
    } catch (mediaError) {
      console.error("Error accessing media devices:", mediaError);
      
      if (mediaError.name === 'NotAllowedError') {
        alert("Please allow camera and microphone access in your browser settings and try again.");
      } else if (mediaError.name === 'NotFoundError' || mediaError.name === 'DevicesNotFoundError') {
        alert("No camera or microphone found. Please check your devices.");
      } else if (mediaError.name === 'NotReadableError' || mediaError.name === 'TrackStartError') {
        alert("Camera or microphone is already in use by another application. Please close other applications and try again.");
      } else {
        alert("Cannot access camera or microphone: " + mediaError.message);
      }
      
      return;
    }
    
    localVideo.srcObject = localStream;
    setupAudioSettings();
    createPeerConnection();
    
    const offer = await peerConnection.createOffer({
      offerToReceiveAudio: true,
      offerToReceiveVideo: type === 'video'
    });
    
    await peerConnection.setLocalDescription(offer);
    
    const offerToSend = {
      type: offer.type,
      sdp: offer.sdp
    };
    
    socket.emit("callUser", { 
      to: targetUser, 
      type: type, 
      offer: offerToSend 
    });
    
    showCallView();
  } catch (error) {
    console.error("Error starting call:", error);
    alert("Error starting call: " + error.message);
  }
}

// --- Socket Event Handlers for Calling ---
socket.on("incomingCall", async (data) => {
  console.log("Incoming call from:", data.from);
  
  if (!data.offer || !data.offer.type || !data.offer.sdp) {
    alert("Received invalid call request. Please try again.");
    return;
  }
  
  callText.textContent = `${data.name} is calling you (${data.type})`;
  popup.classList.remove("hidden");
  
  incomingOffer = data.offer;
  callFromId = data.from;
  callType = data.type;

  document.getElementById("acceptBtn").onclick = async () => {
    popup.classList.add("hidden");
    try {
      // Cleanup any existing streams first
      if (localStream) {
        localStream.getTracks().forEach(track => track.stop());
      }
      
      try {
        localStream = await navigator.mediaDevices.getUserMedia({ 
          video: data.type === 'video', 
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true
          }
        });
      } catch (mediaError) {
        console.error("Error accessing media devices:", mediaError);
        alert("Cannot access camera/microphone: " + mediaError.message);
        socket.emit("rejectCall", { to: callFromId });
        return;
      }
      
      localVideo.srcObject = localStream;
      setupAudioSettings();
      createPeerConnection();
      
      if (!incomingOffer || !incomingOffer.type || !incomingOffer.sdp) {
        throw new Error("Invalid offer received. Cannot establish call.");
      }
      
      await peerConnection.setRemoteDescription(new RTCSessionDescription(incomingOffer));
      const answer = await peerConnection.createAnswer();
      await peerConnection.setLocalDescription(answer);
      
      if (!answer || !answer.type || !answer.sdp) {
        throw new Error("Failed to create valid answer. Cannot establish call.");
      }
      
      const answerToSend = {
        type: answer.type,
        sdp: answer.sdp
      };
      
      socket.emit("acceptCall", { to: callFromId, answer: answerToSend });
      showCallView();
    } catch (error) {
      console.error("Error accepting call:", error);
      alert("Error accepting call: " + error.message);
      socket.emit("rejectCall", { to: callFromId });
      endCall();
    }
  };

  document.getElementById("rejectBtn").onclick = () => {
    socket.emit("rejectCall", { to: callFromId });
    popup.classList.add("hidden");
    endCall();
  };
});

socket.on("callAccepted", async (data) => {
  console.log("Call accepted by:", data.from);
  
  if (peerConnection) {
    try {
      if (!data.answer || !data.answer.type || !data.answer.sdp) {
        throw new Error("Invalid answer received from peer. Cannot establish call.");
      }
      
      await peerConnection.setRemoteDescription(new RTCSessionDescription(data.answer));
    } catch (error) {
      console.error("Error setting remote description:", error);
      alert("Error establishing call connection: " + error.message);
      endCall();
    }
  }
});

socket.on("callRejected", () => {
  alert("Your call was rejected.");
  endCall();
});

socket.on("iceCandidate", async (data) => {
  if (peerConnection && peerConnection.remoteDescription && data.candidate) {
    try {
      await peerConnection.addIceCandidate(new RTCIceCandidate(data.candidate));
    } catch (error) {
      console.error("Error adding received ice candidate", error);
    }
  }
});

socket.on("callEnded", (data) => {
  alert(`${data.name || 'The other user'} ended the call.`);
  endCall();
});

socket.on("callError", (data) => {
  alert(`Call error: ${data.message}`);
  endCall();
});

// --- Call Control Buttons ---
document.getElementById("audioCallBtn").addEventListener("click", () => startCall('audio'));
document.getElementById("videoCallBtn").addEventListener("click", () => startCall('video'));
document.getElementById("endCallBtn").addEventListener("click", () => {
  if (targetUser || callFromId) {
    socket.emit("endCall", { to: targetUser || callFromId });
  }
  endCall();
});

// Mute/Unmute functionality
muteBtn.addEventListener("click", () => {
  if (localStream) {
    const audioTracks = localStream.getAudioTracks();
    if (audioTracks.length > 0) {
      isMuted = !isMuted;
      audioTracks[0].enabled = !isMuted;
      muteBtn.classList.toggle("active", isMuted);
      muteBtn.innerHTML = isMuted ? '<i class="fas fa-microphone-slash"></i>' : '<i class="fas fa-microphone"></i>';
    }
  }
});

// Video on/off functionality
videoBtn.addEventListener("click", () => {
  if (localStream) {
    const videoTracks = localStream.getVideoTracks();
    if (videoTracks.length > 0) {
      isVideoEnabled = !isVideoEnabled;
      videoTracks[0].enabled = isVideoEnabled;
      videoBtn.classList.toggle("active", !isVideoEnabled);
      videoBtn.innerHTML = isVideoEnabled ? '<i class="fas fa-video"></i>' : '<i class="fas fa-video-slash"></i>';
    }
  }
});

// --- End Call Function ---
function endCall() {
  if (localStream) {
    localStream.getTracks().forEach(track => track.stop());
    localStream = null;
  }
  
  if (peerConnection) {
    peerConnection.close();
    peerConnection = null;
  }
  
  if (localVideo.srcObject) {
    localVideo.srcObject = null;
  }
  
  if (remoteVideo.srcObject) {
    remoteVideo.srcObject = null;
  }
  
  callFromId = null;
  callType = null;
  isMuted = false;
  isVideoEnabled = true;
  isInCall = false;
  
  muteBtn.classList.remove("active");
  muteBtn.innerHTML = '<i class="fas fa-microphone"></i>';
  videoBtn.classList.remove("active");
  videoBtn.innerHTML = '<i class="fas fa-video"></i>';
  
  hideCallView();
}