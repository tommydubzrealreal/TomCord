
const $ = id => document.getElementById(id);

let me = null;
let socket = null;
let currentServer = null;
let currentChannel = null;
let isRegister = false;
let currentDm = false;

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {})
    },
    ...options
  });

  const data = await res.json().catch(() => ({}));

  if (!res.ok) throw new Error(data.error || "Something went wrong.");

  return data;
}

function toast(msg) {
  $("toast").textContent = msg;
  $("toast").classList.add("show");
  setTimeout(() => $("toast").classList.remove("show"), 2400);
}

function initials(name) {
  return (name || "?").slice(0, 1).toUpperCase();
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));
}

function showAuth() {
  $("auth").classList.remove("hidden");
  $("app").classList.add("hidden");
}

function showApp() {
  $("auth").classList.add("hidden");
  $("app").classList.remove("hidden");
  $("myName").textContent = me.username;
  $("myAvatar").textContent = initials(me.username);
}

$("toggleAuth").onclick = () => {
  isRegister = !isRegister;
  $("authSubmit").textContent = isRegister ? "Create account" : "Log in";
  $("toggleAuth").textContent = isRegister
    ? "Already have an account? Log in"
    : "Need an account? Register";
  $("authError").textContent = "";
};

$("authForm").onsubmit = async e => {
  e.preventDefault();
  $("authError").textContent = "";

  try {
    const data = await api(
      isRegister ? "/api/register" : "/api/login",
      {
        method: "POST",
        body: JSON.stringify({
          username: $("username").value,
          password: $("password").value
        })
      }
    );

    me = data.user;
    startApp();
  } catch (err) {
    $("authError").textContent = err.message;
  }
};

async function startApp() {
  showApp();
  socket = io();
  socket.on("connect_error", () =>
    toast("Chat connection failed. Refresh the page.")
  );
  socket.on("new-message", renderMessage);
  await loadServers();
  await loadUsers();
}

async function loadServers() {
  const { servers } = await api("/api/servers");
  $("serverList").innerHTML = "";

  servers.forEach(s => {
    const b = document.createElement("button");
    b.className = "server-icon" +
      (s.id === currentServer ? " active" : "");
    b.textContent = initials(s.name);
    b.title = s.name;
    b.onclick = () => selectServer(s);
    $("serverList").append(b);
  });

  if (servers.length && !currentServer)
    await selectServer(servers[0]);
}

async function selectServer(s) {
  currentServer = s.id;
  currentDm = false;
  $("serverName").textContent = s.name;

  await loadServers();

  const { channels } = await api(
    `/api/servers/${s.id}/channels`
  );

  $("channelList").innerHTML = "";

  channels.forEach(c => {
    const b = document.createElement("button");
    b.className = "nav-item";
    b.textContent = c.name;
    b.onclick = () => selectChannel(c.id, c.name, false);
    $("channelList").append(b);
  });

  if (channels.length) {
    selectChannel(channels[0].id, channels[0].name, false);
  } else {
    $("messages").innerHTML = "";
    currentChannel = null;
  }
}

async function selectChannel(id, name, isDm, dmName = "") {
  currentChannel = id;
  currentDm = isDm;

  $("channelName").textContent = isDm ? dmName : name;
  $("messageInput").placeholder =
    "Message " + (isDm ? "@" + dmName : "#" + name);

  document.querySelectorAll(".nav-item").forEach(x =>
    x.classList.remove("active")
  );

  const { messages } = await api(`/api/channels/${id}/messages`);

  $("messages").innerHTML = "";
  messages.forEach(renderMessage);

  if (!messages.length) showWelcome();

  socket.emit("join-channel", id);
}

function showWelcome() {
  const d = document.createElement("div");
  d.className = "welcome";
  d.innerHTML =
    "<h2>Welcome!</h2><p>This is the beginning of the conversation.</p>";
  $("messages").append(d);
}

function renderMessage(m) {
  const welcome = $("messages").querySelector(".welcome");
  if (welcome) welcome.remove();

  const el = document.createElement("div");
  el.className = "message";

  const safe = escapeHtml(m.content).replace(
    /(https?:\/\/[^\s<]+)/g,
    '<a href="$1" target="_blank" rel="noopener">$1</a>'
  );

  el.innerHTML = `
    <div class="avatar">${escapeHtml(initials(m.username))}</div>
    <div class="message-body">
      <div class="message-meta">
        <b>${escapeHtml(m.username)}</b>
        <time>${new Date(m.created_at + "Z").toLocaleString()}</time>
      </div>
      <div class="message-text">${safe}</div>
    </div>
  `;

  $("messages").append(el);
  $("messages").scrollTop = $("messages").scrollHeight;
}

$("messageForm").onsubmit = e => {
  e.preventDefault();

  const content = $("messageInput").value.trim();

  if (!content || !currentChannel) return;

  socket.emit("send-message", {
    channelId: currentChannel,
    content
  });

  $("messageInput").value = "";
};

$("addServer").onclick = async () => {
  const name = prompt("Name your server:");
  if (!name) return;

  try {
    const s = await api("/api/servers", {
      method: "POST",
      body: JSON.stringify({ name })
    });

    await loadServers();
    await selectServer(s);
    toast("Server created.");
  } catch (e) {
    toast(e.message);
  }
};

$("addChannel").onclick = async () => {
  if (!currentServer || currentDm)
    return toast("Select a server first.");

  const name = prompt("Channel name:");
  if (!name) return;

  try {
    const c = await api(
      `/api/servers/${currentServer}/channels`,
      {
        method: "POST",
        body: JSON.stringify({ name })
      }
    );

    await selectServer({
      id: currentServer,
      name: $("serverName").textContent
    });

    await selectChannel(c.id, c.name, false);
  } catch (e) {
    toast(e.message);
  }
};

async function loadUsers() {
  const { users } = await api("/api/users");
  $("userList").innerHTML = "";

  users.forEach(u => {
    const b = document.createElement("button");
    b.className = "nav-item dm-item";
    b.textContent = u.username;

    b.onclick = async () => {
      try {
        const d = await api(`/api/dms/${u.id}`, {
          method: "POST",
          body: "{}"
        });

        selectChannel(d.channelId, "", true, d.username);
      } catch (e) {
        toast(e.message);
      }
    };

    $("userList").append(b);
  });
}

$("addDm").onclick = () => {
  $("userList").scrollIntoView({ behavior: "smooth" });
};

$("logout").onclick = async () => {
  await api("/api/logout", { method: "POST" });

  if (socket) socket.disconnect();

  me = null;
  currentServer = null;
  currentChannel = null;

  showAuth();
};

$("imageUpload").onchange = async e => {
  const file = e.target.files[0];
  if (!file) return;

  const fd = new FormData();
  fd.append("image", file);

  try {
    const r = await fetch("/api/upload", {
      method: "POST",
      body: fd
    });

    const d = await r.json();

    if (!r.ok) throw new Error(d.error);

    $("messageInput").value +=
      ($("messageInput").value ? " " : "") +
      location.origin + d.url;

    $("messageInput").focus();
  } catch (err) {
    toast(err.message);
  }

  e.target.value = "";
};

(async () => {
  try {
    const d = await api("/api/me");

    if (d.user) {
      me = d.user;
      startApp();
    } else {
      showAuth();
    }
  } catch (e) {
    showAuth();
  }
})();
