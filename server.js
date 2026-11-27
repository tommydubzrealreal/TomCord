const express = require("express");
const http = require("http");
const session = require("express-session");
const SQLiteStore = require("connect-sqlite3")(session);
const bcrypt = require("bcryptjs");
const sqlite3 = require("sqlite3").verbose();
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const PORT = process.env.PORT || 3000;
const dbDir = process.env.DB_PATH ? path.dirname(process.env.DB_PATH) : __dirname;
fs.mkdirSync(dbDir, { recursive: true });
const dbFile = process.env.DB_PATH || path.join(__dirname, "tomcord.sqlite");
const db = new sqlite3.Database(dbFile);

db.serialize(() => {
  db.run("PRAGMA foreign_keys = ON");
  db.run(`CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP
  )`);
  db.run(`CREATE TABLE IF NOT EXISTS servers (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, owner_id INTEGER NOT NULL
  )`);
  db.run(`CREATE TABLE IF NOT EXISTS memberships (
    user_id INTEGER NOT NULL, server_id INTEGER NOT NULL,
    PRIMARY KEY(user_id, server_id)
  )`);
  db.run(`CREATE TABLE IF NOT EXISTS channels (
    id INTEGER PRIMARY KEY AUTOINCREMENT, server_id INTEGER, name TEXT NOT NULL,
    type TEXT DEFAULT 'text', user_a INTEGER, user_b INTEGER
  )`);
  db.run(`CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT, channel_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL, content TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP
  )`);
});

const sessionMiddleware = session({
  store: new SQLiteStore({ db: "sessions.sqlite", dir: dbDir }),
  secret: process.env.SESSION_SECRET || "change-this-secret-before-deploying",
  resave: false, saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 7 * 24 * 60 * 60 * 1000 }
});
app.use(express.json({ limit: "2mb" }));
app.use(sessionMiddleware);
io.engine.use(sessionMiddleware);
app.use("/uploads", express.static(path.join(__dirname, "uploads")));
app.use(express.static(path.join(__dirname, "public")));

const uploadDir = path.join(__dirname, "uploads");
fs.mkdirSync(uploadDir, { recursive: true });
const storage = multer.diskStorage({
  destination: (_, __, cb) => cb(null, uploadDir),
  filename: (_, file, cb) => cb(null, Date.now() + "-" + Math.random().toString(36).slice(2) + path.extname(file.originalname).slice(0, 10))
});
const upload = multer({ storage, limits: { fileSize: 8 * 1024 * 1024 }, fileFilter: (_, f, cb) => {
  cb(null, ["image/png", "image/jpeg", "image/gif", "image/webp"].includes(f.mimetype));
}});

const run = (sql, params=[]) => new Promise((resolve,reject)=>db.run(sql,params,function(e){e?reject(e):resolve(this)}));
const get = (sql, params=[]) => new Promise((resolve,reject)=>db.get(sql,params,(e,r)=>e?reject(e):resolve(r)));
const all = (sql, params=[]) => new Promise((resolve,reject)=>db.all(sql,params,(e,r)=>e?reject(e):resolve(r)));
const auth = (req,res,next) => req.session.user ? next() : res.status(401).json({error:"Please log in."});
const cleanUser = u => ({id:u.id, username:u.username});

app.post("/api/register", async (req,res) => {
  try {
    const username = String(req.body.username || "").trim();
    const password = String(req.body.password || "");
    if (!/^[a-zA-Z0-9_]{3,20}$/.test(username)) return res.status(400).json({error:"Username must be 3–20 letters, numbers, or underscores."});
    if (password.length < 8) return res.status(400).json({error:"Password must be at least 8 characters."});
    const hash = await bcrypt.hash(password, 12);
    const result = await run("INSERT INTO users(username,password) VALUES(?,?)",[username,hash]);
    const user = {id:result.lastID,username};
    const s = await run("INSERT INTO servers(name,owner_id) VALUES(?,?)",[username + "'s server",user.id]);
    await run("INSERT INTO memberships(user_id,server_id) VALUES(?,?)",[user.id,s.lastID]);
    await run("INSERT INTO channels(server_id,name) VALUES(?,?)",[s.lastID,"general"]);
    req.session.user = user;
    res.json({user});
  } catch(e) { res.status(400).json({error:"That username may already be taken."}); }
});
app.post("/api/login", async (req,res) => {
  const u = await get("SELECT * FROM users WHERE username=?",[String(req.body.username||"").trim()]);
  if (!u || !(await bcrypt.compare(String(req.body.password||""),u.password))) return res.status(401).json({error:"Incorrect username or password."});
  req.session.user = cleanUser(u); res.json({user:req.session.user});
});
app.post("/api/logout", auth, (req,res)=>req.session.destroy(()=>res.json({ok:true})));
app.get("/api/me", (req,res)=>res.json({user:req.session.user||null}));

app.get("/api/servers", auth, async (req,res) => {
  const servers = await all(`SELECT s.id,s.name FROM servers s JOIN memberships m ON m.server_id=s.id WHERE m.user_id=? ORDER BY s.id`,[req.session.user.id]);
  res.json({servers});
});
app.post("/api/servers", auth, async (req,res) => {
  const name = String(req.body.name||"").trim().slice(0,32);
  if (!name) return res.status(400).json({error:"Enter a server name."});
  const r = await run("INSERT INTO servers(name,owner_id) VALUES(?,?)",[name,req.session.user.id]);
  await run("INSERT INTO memberships(user_id,server_id) VALUES(?,?)",[req.session.user.id,r.lastID]);
  await run("INSERT INTO channels(server_id,name) VALUES(?,?)",[r.lastID,"general"]);
  res.json({id:r.lastID,name});
});
app.get("/api/servers/:id/channels", auth, async (req,res) => {
  const sid = Number(req.params.id);
  const member = await get("SELECT 1 FROM memberships WHERE user_id=? AND server_id=?",[req.session.user.id,sid]);
  if (!member) return res.status(403).json({error:"You are not a member of this server."});
  res.json({channels:await all("SELECT id,name FROM channels WHERE server_id=? AND type='text' ORDER BY id",[sid])});
});
app.post("/api/servers/:id/channels", auth, async (req,res) => {
  const sid = Number(req.params.id), name = String(req.body.name||"").trim().toLowerCase().replace(/[^a-z0-9-]/g,"-").slice(0,32);
  const member = await get("SELECT 1 FROM memberships WHERE user_id=? AND server_id=?",[req.session.user.id,sid]);
  if (!member) return res.status(403).json({error:"Not a server member."});
  if (!name) return res.status(400).json({error:"Enter a channel name."});
  const r = await run("INSERT INTO channels(server_id,name) VALUES(?,?)",[sid,name]);
  res.json({id:r.lastID,name});
});
app.get("/api/channels/:id/messages", auth, async (req,res) => {
  const channel = await get("SELECT * FROM channels WHERE id=?",[Number(req.params.id)]);
  if (!channel) return res.status(404).json({error:"Channel not found."});
  if (channel.type === "dm") {
    if (![channel.user_a,channel.user_b].includes(req.session.user.id)) return res.sendStatus(403);
  } else {
    const member = await get("SELECT 1 FROM memberships WHERE user_id=? AND server_id=?",[req.session.user.id,channel.server_id]);
    if (!member) return res.sendStatus(403);
  }
  const messages = await all(`SELECT m.id,m.content,m.created_at,u.username FROM messages m JOIN users u ON u.id=m.user_id WHERE m.channel_id=? ORDER BY m.id DESC LIMIT 100`,[channel.id]);
  res.json({messages:messages.reverse()});
});
app.get("/api/users", auth, async (req,res) => {
  const users = await all("SELECT id,username FROM users WHERE id != ? ORDER BY username LIMIT 100",[req.session.user.id]);
  res.json({users});
});
app.post("/api/dms/:userId", auth, async (req,res) => {
  const other = Number(req.params.userId), me = req.session.user.id;
  if (other === me || !await get("SELECT id FROM users WHERE id=?",[other])) return res.status(404).json({error:"User not found."});
  let channel = await get("SELECT * FROM channels WHERE type='dm' AND user_a=? AND user_b=?",[Math.min(me,other),Math.max(me,other)]);
  if (!channel) {
    const r = await run("INSERT INTO channels(name,type,user_a,user_b) VALUES(?,?,?,?)",["direct-message","dm",Math.min(me,other),Math.max(me,other)]);
    channel = {id:r.lastID};
  }
  res.json({channelId:channel.id,username:(await get("SELECT username FROM users WHERE id=?",[other])).username});
});
app.post("/api/upload", auth, upload.single("image"), (req,res) => {
  if (!req.file) return res.status(400).json({error:"Choose a PNG, JPG, GIF, or WEBP image under 8 MB."});
  res.json({url:"/uploads/"+req.file.filename});
});

io.use((socket,next)=> {
  const sess = socket.request.session;
  if (sess && sess.user) { socket.user = sess.user; next(); }
  else next(new Error("Unauthorized"));
});
io.on("connection", socket => {
  socket.on("join-channel", async channelId => {
    const channel = await get("SELECT * FROM channels WHERE id=?",[Number(channelId)]);
    if (!channel) return;
    let allowed = false;
    if (channel.type === "dm") allowed = [channel.user_a,channel.user_b].includes(socket.user.id);
    else allowed = !!(await get("SELECT 1 FROM memberships WHERE user_id=? AND server_id=?",[socket.user.id,channel.server_id]));
    if (allowed) { for (const room of socket.rooms) if (room !== socket.id) socket.leave(room); socket.join("channel-"+channel.id); }
  });
  socket.on("send-message", async data => {
    const channelId = Number(data && data.channelId), content = String(data && data.content || "").trim().slice(0,2000);
    if (!content) return;
    const channel = await get("SELECT * FROM channels WHERE id=?",[channelId]);
    if (!channel) return;
    let allowed = false;
    if (channel.type === "dm") allowed = [channel.user_a,channel.user_b].includes(socket.user.id);
    else allowed = !!(await get("SELECT 1 FROM memberships WHERE user_id=? AND server_id=?",[socket.user.id,channel.server_id]));
    if (!allowed) return;
    const r = await run("INSERT INTO messages(channel_id,user_id,content) VALUES(?,?,?)",[channelId,socket.user.id,content]);
    const msg = await get("SELECT m.id,m.content,m.created_at,u.username FROM messages m JOIN users u ON u.id=m.user_id WHERE m.id=?",[r.lastID]);
    io.to("channel-"+channelId).emit("new-message",msg);
  });
});
server.listen(PORT,()=>console.log("TomCord running on port "+PORT));
