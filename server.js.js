const WebSocket = require('ws');

class ChatServer {
  constructor(port = 8080) {
    this.wss = new WebSocket.Server({ port });
    this.clients = new Map(); // websocket -> client info
    this.rooms = new Map(); // room name -> Set of usernames
    this.userRooms = new Map(); // username -> Set of room names
    this.bannedUsers = new Map(); // room -> Set of banned usernames
    this.roomCreators = new Map(); // room -> creator username
    
    console.log(`Chat server started on port ${port}`);
    this.setupServer();
  }

  setupServer() {
    this.wss.on('connection', (ws) => {
      console.log('New client connected');
      
      ws.on('message', (data) => {
        try {
          const message = JSON.parse(data.toString());
          this.handleMessage(ws, message);
        } catch (error) {
          console.error('Invalid JSON received:', error);
          this.sendError(ws, 'Invalid JSON format');
        }
      });

      ws.on('close', () => {
        this.handleDisconnect(ws);
      });

      ws.on('error', (error) => {
        console.error('WebSocket error:', error);
      });
    });
  }

  handleMessage(ws, message) {
    const { type, username, ...data } = message;

    if (!username) {
      this.sendError(ws, 'Username required');
      return;
    }

    // Register client if not already registered
    if (!this.clients.has(ws)) {
      this.registerClient(ws, username);
    }

    switch (type) {
      case 'joinRoom':
        this.handleJoinRoom(ws, username, data.room);
        break;
      case 'leaveRoom':
        this.handleLeaveRoom(ws, username, data.room);
        break;
      case 'sendMessage':
        this.handleSendMessage(ws, username, data);
        break;
      case 'replyMessage':
        this.handleReplyMessage(ws, username, data);
        break;
      case 'reactMessage':
        this.handleReactMessage(ws, username, data);
        break;
      case 'typing':
        this.handleTyping(ws, username, data);
        break;
      case 'kickUser':
        this.handleKickUser(ws, username, data);
        break;
      case 'banUser':
        this.handleBanUser(ws, username, data);
        break;
      case 'disconnectUser':
        this.handleDisconnectUser(ws, username, data);
        break;
      default:
        this.sendError(ws, `Unknown message type: ${type}`);
    }
  }

  registerClient(ws, username) {
    this.clients.set(ws, { username });
    
    // Auto-join Global room
    this.joinUserToRoom(username, 'Global');
    
    // Initialize user rooms if not exists
    if (!this.userRooms.has(username)) {
      this.userRooms.set(username, new Set(['Global']));
    }

    this.broadcast('Global', {
      type: 'userJoined',
      username,
      room: 'Global',
      timestamp: Date.now()
    }, username); //

    console.log(`User ${username} connected and joined Global room`);
  }

  handleJoinRoom(ws, username, room) {
    if (!room) {
      this.sendError(ws, 'Room name required');
      return;
    }

    // Check if user is banned from this room
    if (this.isUserBanned(username, room)) {
      this.sendError(ws, `You are banned from room: ${room}`);
      return;
    }

    const userRooms = this.userRooms.get(username) || new Set();
    
    // Check room limit
    if (userRooms.size >= 3) {
      this.sendError(ws, 'Maximum 3 rooms allowed');
      return;
    }

    // Check if already in room
    if (userRooms.has(room)) {
      this.sendError(ws, `Already in room: ${room}`);
      return;
    }

    this.joinUserToRoom(username, room);
    userRooms.add(room);

    // Set room creator if it's a new room
    if (!this.roomCreators.has(room)) {
      this.roomCreators.set(room, username);
    }

    this.broadcast(room, {
      type: 'userJoined',
      username,
      room,
      timestamp: Date.now()
    }, username);

    this.sendToUser(ws, {
      type: 'joinedRoom',
      room,
      isCreator: this.roomCreators.get(room) === username,
      timestamp: Date.now()
    });

    console.log(`User ${username} joined room: ${room}`);
  }

  handleLeaveRoom(ws, username, room) {
    if (!room || room === 'Global') {
      this.sendError(ws, 'Cannot leave Global room');
      return;
    }

    const userRooms = this.userRooms.get(username);
    if (!userRooms || !userRooms.has(room)) {
      this.sendError(ws, `Not in room: ${room}`);
      return;
    }

    this.removeUserFromRoom(username, room);
    userRooms.delete(room);

    this.broadcast(room, {
      type: 'userLeft',
      username,
      room,
      timestamp: Date.now()
    }, username); 

    this.sendToUser(ws, {
      type: 'leftRoom',
      room,
      timestamp: Date.now()
    });

    console.log(`User ${username} left room: ${room}`);
  }

  handleSendMessage(ws, username, data) {
    const { room, message, replyTo } = data;

    if (!room || !message) {
      this.sendError(ws, 'Room and message required');
      return;
    }

    if (!this.isUserInRoom(username, room)) {
      this.sendError(ws, `Not in room: ${room}`);
      return;
    }

    this.broadcast(room, {
      type: 'newMessage',
      username,
      room,
      message,
      replyTo: replyTo || null,
      timestamp: Date.now()
    });

    console.log(`Message sent by ${username} in ${room}: ${message}`);
  }

  handleReplyMessage(ws, username, data) {
    const { room, message, replyTo } = data;

    if (!room || !message || !replyTo) {
      this.sendError(ws, 'Room, message, and replyTo required');
      return;
    }

    if (!this.isUserInRoom(username, room)) {
      this.sendError(ws, `Not in room: ${room}`);
      return;
    }

    this.broadcast(room, {
      type: 'newMessage',
      username,
      room,
      message,
      replyTo,
      timestamp: Date.now()
    });

    console.log(`Reply sent by ${username} in ${room} to ${replyTo}: ${message}`);
  }

  handleReactMessage(ws, username, data) {
    const { room, target, emoji } = data;

    if (!room || !target || !emoji) {
      this.sendError(ws, 'Room, target, and emoji required');
      return;
    }

    if (!this.isUserInRoom(username, room)) {
      this.sendError(ws, `Not in room: ${room}`);
      return;
    }

    this.broadcast(room, {
      type: 'messageReaction',
      target,
      username,
      room,
      emoji,
      timestamp: Date.now()
    });

    console.log(`Reaction ${emoji} added by ${username} to message ${target} in ${room}`);
  }

  handleTyping(ws, username, data) {
    const { room, isTyping } = data;

    if (!room) {
      this.sendError(ws, 'Room required');
      return;
    }

    if (!this.isUserInRoom(username, room)) {
      this.sendError(ws, `Not in room: ${room}`);
      return;
    }

    this.broadcast(room, {
      type: 'userTyping',
      username,
      room,
      isTyping: !!isTyping,
      timestamp: Date.now()
    }, username); 
  }

  handleKickUser(ws, username, data) {
    const { room, targetUser } = data;

    if (!room || !targetUser) {
      this.sendError(ws, 'Room and targetUser required');
      return;
    }

    if (!this.canKickUser(username, room)) {
      this.sendError(ws, 'Permission denied');
      return;
    }

    if (!this.isUserInRoom(targetUser, room)) {
      this.sendError(ws, `User ${targetUser} not in room: ${room}`);
      return;
    }

    // Remove user from room
    this.removeUserFromRoom(targetUser, room);
    const userRooms = this.userRooms.get(targetUser);
    if (userRooms) {
      userRooms.delete(room);
    }

    // Notify the kicked user
    const targetWs = this.findUserWebSocket(targetUser);
    if (targetWs) {
      this.sendToUser(targetWs, {
        type: 'kicked',
        room,
        by: username,
        timestamp: Date.now()
      });
    }

    // Notify room
    this.broadcast(room, {
      type: 'userKicked',
      username: targetUser,
      room,
      by: username,
      timestamp: Date.now()
    });

    console.log(`User ${targetUser} kicked from ${room} by ${username}`);
  }

  handleBanUser(ws, username, data) {
    const { room, targetUser } = data;

    if (!room || !targetUser) {
      this.sendError(ws, 'Room and targetUser required');
      return;
    }

    if (!this.canKickUser(username, room)) {
      this.sendError(ws, 'Permission denied');
      return;
    }

    // Add to banned list
    if (!this.bannedUsers.has(room)) {
      this.bannedUsers.set(room, new Set());
    }
    this.bannedUsers.get(room).add(targetUser);

    // Remove user from room if present
    if (this.isUserInRoom(targetUser, room)) {
      this.removeUserFromRoom(targetUser, room);
      const userRooms = this.userRooms.get(targetUser);
      if (userRooms) {
        userRooms.delete(room);
      }

      // Notify the banned user
      const targetWs = this.findUserWebSocket(targetUser);
      if (targetWs) {
        this.sendToUser(targetWs, {
          type: 'banned',
          room,
          by: username,
          timestamp: Date.now()
        });
      }
    }

    // Notify room
    this.broadcast(room, {
      type: 'userBanned',
      username: targetUser,
      room,
      by: username,
      timestamp: Date.now()
    });

    console.log(`User ${targetUser} banned from ${room} by ${username}`);
  }

  handleDisconnectUser(ws, username, data) {
    const { targetUser } = data;

    if (!targetUser) {
      this.sendError(ws, 'targetUser required');
      return;
    }

    if (!this.isAdmin(username)) {
      this.sendError(ws, 'Permission denied - admin required');
      return;
    }

    const targetWs = this.findUserWebSocket(targetUser);
    if (!targetWs) {
      this.sendError(ws, `User ${targetUser} not found`);
      return;
    }

    // Notify user before disconnecting
    this.sendToUser(targetWs, {
      type: 'disconnected',
      by: username,
      timestamp: Date.now()
    });

    // Close the connection
    targetWs.close();

    console.log(`User ${targetUser} disconnected by admin ${username}`);
  }

  handleDisconnect(ws) {
    const clientInfo = this.clients.get(ws);
    if (!clientInfo) return;

    const { username } = clientInfo;
    
    // Remove from all rooms
    const userRooms = this.userRooms.get(username) || new Set();
    userRooms.forEach(room => {
      this.removeUserFromRoom(username, room);
      this.broadcast(room, {
        type: 'userLeft',
        username,
        room,
        timestamp: Date.now()
      }, username); // 👈 exclude self
    });

    // Clean up
    this.clients.delete(ws);
    this.userRooms.delete(username);

    console.log(`User ${username} disconnected`);
  }

  // Helper methods
  joinUserToRoom(username, room) {
    if (!this.rooms.has(room)) {
      this.rooms.set(room, new Set());
    }
    this.rooms.get(room).add(username);
  }

  removeUserFromRoom(username, room) {
    const roomUsers = this.rooms.get(room);
    if (roomUsers) {
      roomUsers.delete(username);
      if (roomUsers.size === 0) {
        this.rooms.delete(room);
        this.roomCreators.delete(room);
        this.bannedUsers.delete(room);
      }
    }
  }

  isUserInRoom(username, room) {
    const roomUsers = this.rooms.get(room);
    return roomUsers && roomUsers.has(username);
  }

  isUserBanned(username, room) {
    const bannedUsers = this.bannedUsers.get(room);
    return bannedUsers && bannedUsers.has(username);
  }

  isAdmin(username) {
    return username.toLowerCase().includes('admin');
  }

  canKickUser(username, room) {
    return this.isAdmin(username) || this.roomCreators.get(room) === username;
  }

  findUserWebSocket(username) {
    for (const [ws, clientInfo] of this.clients.entries()) {
      if (clientInfo.username === username) {
        return ws;
      }
    }
    return null;
  }

  broadcast(room, message, excludeUsername = null) {
    const roomUsers = this.rooms.get(room);
    if (!roomUsers) return;
  
    for (const [ws, clientInfo] of this.clients.entries()) {
      const isInRoom = roomUsers.has(clientInfo.username);
      const isExcluded = clientInfo.username === excludeUsername;
  
      if (isInRoom && !isExcluded) {
        this.sendToUser(ws, message);
      }
    }
  }

  broadcastExcept(room, exceptUsername, message) {
    const roomUsers = this.rooms.get(room);
    if (!roomUsers) return;

    for (const [ws, clientInfo] of this.clients.entries()) {
      if (roomUsers.has(clientInfo.username) && clientInfo.username !== exceptUsername) {
        this.sendToUser(ws, message);
      }
    }
  }

  sendToUser(ws, message) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(message));
    }
  }

  sendError(ws, error) {
    this.sendToUser(ws, {
      type: 'error',
      error,
      timestamp: Date.now()
    });
  }
}

// Start the server
const server = new ChatServer(process.env.PORT || 8080);

// Graceful shutdown
process.on('SIGINT', () => {
  console.log('Shutting down server...');
  server.wss.close(() => {
    console.log('Server closed');
    process.exit(0);
  });
});

module.exports = ChatServer;
