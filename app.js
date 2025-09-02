const express = require("express");
const app = express();
const http = require("http").createServer(app);
const io = require("socket.io")(http, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

app.use(express.static("public"));
let users = {};

io.on("connection", (socket) => {
  console.log("New user connected:", socket.id);

  socket.on("newUser", (name) => {
    users[socket.id] = name;
    io.emit("onlineUsers", users);
  });

  socket.on("chatMessage", (data) => {
    const messageId = Date.now() + Math.random().toString(36).substr(2, 5);
    
    // Fix for duplicate messages - only send to others, not back to sender
    if (data.to) {
      // Private message
      socket.to(data.to).emit("message", { 
        text: data.text, 
        user: data.user, 
        from: socket.id,
        id: messageId
      });
      
      // Send confirmation to sender
      socket.emit("message", {
        text: data.text,
        user: data.user,
        from: socket.id,
        id: messageId,
        isOwnMessage: true,
        to: data.to
      });
    } else {
      // Broadcast message to everyone except sender
      socket.broadcast.emit("message", { 
        text: data.text, 
        user: data.user,
        from: socket.id,
        id: messageId
      });
      
      // Send confirmation to sender
      socket.emit("message", {
        text: data.text,
        user: data.user,
        from: socket.id,
        id: messageId,
        isOwnMessage: true
      });
    }
  });

  socket.on("typing", (data) => {
    socket.to(data.to).emit("showTyping", { 
      user: data.user, 
      from: socket.id 
    });
  });

  // WebRTC Signaling
  socket.on("callUser", (data) => {
    console.log("Calling user:", data.to);
    
    if (!data.offer || !data.offer.type || !data.offer.sdp) {
      socket.emit("callError", { message: "Failed to create valid call offer" });
      return;
    }
    
    const offerToSend = {
      type: data.offer.type,
      sdp: data.offer.sdp
    };
    
    io.to(data.to).emit("incomingCall", { 
      from: socket.id, 
      name: users[socket.id], 
      type: data.type, 
      offer: offerToSend 
    });
  });

  socket.on("acceptCall", (data) => {
    console.log("Accepting call from:", data.to);
    
    if (!data.answer || !data.answer.type || !data.answer.sdp) {
      socket.emit("callError", { message: "Failed to create valid call answer" });
      return;
    }
    
    const answerToSend = {
      type: data.answer.type,
      sdp: data.answer.sdp
    };
    
    io.to(data.to).emit("callAccepted", { 
      from: socket.id, 
      answer: answerToSend 
    });
  });

  socket.on("iceCandidate", (data) => {
    io.to(data.to).emit("iceCandidate", { 
      from: socket.id, 
      candidate: data.candidate 
    });
  });
  
  socket.on("rejectCall", (data) => {
    io.to(data.to).emit("callRejected", { 
      from: socket.id 
    });
  });
  
  socket.on("endCall", (data) => {
    io.to(data.to).emit("callEnded", {
      from: socket.id,
      name: users[socket.id] || "Unknown user"
    });
  });

  socket.on("disconnect", () => {
    console.log("User disconnected:", socket.id);
    delete users[socket.id];
    io.emit("onlineUsers", users);
  });
});

const PORT = process.env.PORT || 10000;
http.listen(PORT, '0.0.0.0', () => {
  console.log(`Server running on port ${PORT}`);
});