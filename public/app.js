const loginScreen = document.getElementById('login-screen');
const appScreen = document.getElementById('app-screen');
const statusText = document.getElementById('statusText');
const statusIndicator = document.getElementById('statusIndicator');
const statusIcon = document.getElementById('statusIcon');
const btnOpen = document.getElementById('btnOpen');
const updateSuccessCheck = document.getElementById('updateSuccessCheck');
const progressContainer = document.getElementById('progressContainer');
const progressLabel = document.getElementById('progressLabel');

// --- VARIÁVEIS DE ESTADO PORTÃO ---
let estadoAtual = "DESCONHECIDO"; 
let timerMovimento = null;
const TEMPO_CICLO = 15000;  
let ultimaDirecao = "FECHANDO"; 
let emProcessoDeUpdate = false; 

// --- VARIÁVEIS DE ESTADO BOMBA ---
let bombaCountdownTimer = null;
let tempoRestanteBomba = 0; 
let tipoContagemAtual = "LIGADA";

// --- VARIÁVEIS DE ESTADO VÁLVULAS IRRIGAÇÃO ---
const estadoValvulas = {
    caixa: false,
    lateral: false,
    acerola: false,
    palmeiras: false,
    escadas: false
};

const timersValvulas = {};

const NOMES_SETORES = {
    acerola: "Pé de Acerola",
    palmeiras: "Palmeiras",
    lateral: "Lateral",
    escadas: "Escadas / Entrada",
    caixa: "Caixa D'água"
};

let valvulaSelecionadaId = null;
let evtSource = null;
let sseReconnectTimer = null;
let deferredInstallPrompt = null;

// --- PWA: SERVICE WORKER & INSTALAÇÃO ---
if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('/sw.js', { scope: '/' })
            .catch((err) => console.warn('Falha ao registrar Service Worker:', err));
    });
}

window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    const btnInstall = document.getElementById('btnInstallPwa');
    if (btnInstall) btnInstall.classList.remove('hidden');
});

window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    const btnInstall = document.getElementById('btnInstallPwa');
    if (btnInstall) btnInstall.classList.add('hidden');
    showToast('Aplicativo instalado!', 'success');
});

async function instalarPWA() {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    const { outcome } = await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    const btnInstall = document.getElementById('btnInstallPwa');
    if (outcome === 'accepted' && btnInstall) {
        btnInstall.classList.add('hidden');
    }
}

window.addEventListener('online', () => {
    showToast('Conexão restabelecida', 'success');
    if (localStorage.getItem('gate_token')) {
        conectarSSE();
        sincronizarEstados();
    }
});

window.addEventListener('offline', () => {
    showToast('Sem conexão com a internet', 'error');
});

document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && localStorage.getItem('gate_token')) {
        if (!evtSource || evtSource.readyState === EventSource.CLOSED) {
            conectarSSE();
        }
        sincronizarEstados();
    }
});

// --- INICIALIZAÇÃO ---
const savedToken = localStorage.getItem('gate_token');
const savedName = localStorage.getItem('gate_username');

if (savedName) document.getElementById('nameInput').value = savedName;
if (savedToken) mostrarApp();

// Fecha modais ao clicar fora do card (no fundo escuro)
document.getElementById('valvula-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'valvula-modal') fecharValvulaModal();
});
document.getElementById('night-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'night-modal') fecharNightModal();
});

// --- TOASTS ---
function showToast(message, type = 'info') {
    const container = document.getElementById('toast-container');
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    let icon = type === 'success' ? 'ph-check-circle' : (type === 'error' ? 'ph-warning' : 'ph-info');
    toast.innerHTML = `<i class="ph ${icon}"></i> <span>${message}</span>`;
    container.appendChild(toast);
    setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transform = 'translateY(-20px)';
        toast.addEventListener('transitionend', () => toast.remove());
    }, 3500);
}

// --- LOGIN ---
async function fazerLogin() {
    const name = document.getElementById('nameInput').value.trim();
    const password = document.getElementById('passwordInput').value;
    const btn = document.getElementById('btnLogin');
    const errorMsg = document.getElementById('loginError');

    if (!name) { errorMsg.innerText = "Por favor, digite seu nome."; return; }

    btn.innerHTML = `<i class="ph ph-spinner ph-spin"></i> Verificando...`; btn.disabled = true;
    try {
        const res = await fetch('/api/login', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password, name })
        });
        const data = await res.json();
        if (data.success) {
            localStorage.setItem('gate_token', data.token);
            localStorage.setItem('gate_username', name);
            mostrarApp();
            showToast(`Bem-vindo, ${name}!`, "success");
        } else {
            errorMsg.innerText = "Senha Incorreta!";
            showToast("Senha incorreta", "error");
        }
    } catch (e) { 
        errorMsg.innerText = "Erro de conexão";
    }
    btn.innerHTML = `ENTRAR <i class="ph ph-arrow-right"></i>`; btn.disabled = false;
}

function tratarSessaoExpirada() {
    const jaNaTelaLogin = !localStorage.getItem('gate_token') && !loginScreen.classList.contains('hidden');
    localStorage.removeItem('gate_token');
    if (sseReconnectTimer) {
        clearTimeout(sseReconnectTimer);
        sseReconnectTimer = null;
    }
    if (evtSource) {
        evtSource.close();
        evtSource = null;
    }
    appScreen.classList.add('hidden');
    loginScreen.classList.remove('hidden');
    if (!jaNaTelaLogin) {
        showToast('Sessão expirada. Faça login novamente.', 'error');
    }
}

async function apiAuthFetch(url, options = {}) {
    const token = localStorage.getItem('gate_token');
    const headers = {
        ...(options.headers || {}),
        'Authorization': token || ''
    };
    const res = await fetch(url, { ...options, headers });
    if (res.status === 401 || res.status === 403) {
        const clone = res.clone();
        try {
            const data = await clone.json();
            if (data?.error && !data.error.toLowerCase().includes('noturna')) {
                tratarSessaoExpirada();
            }
        } catch {
            tratarSessaoExpirada();
        }
    }
    return res;
}

function sincronizarEstados() {
    if (!localStorage.getItem('gate_token')) return;

    apiAuthFetch('/api/acionar', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dispositivo: "portao", comando_customizado: "CHECAR_STATUS" })
    }).catch(() => console.log("Erro inicial portão"));

    apiAuthFetch('/api/acionar', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dispositivo: "bomba", comando_customizado: "CHECAR_STATUS" })
    }).catch(() => console.log("Erro inicial bomba"));

    apiAuthFetch('/api/acionar', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dispositivo: "valvula", subId: "todas", comando_customizado: "CHECAR_STATUS" })
    }).catch(() => console.log("Erro inicial válvulas"));
}

async function mostrarApp() {
    loginScreen.classList.add('hidden');
    appScreen.classList.remove('hidden');

    try {
        const check = await apiAuthFetch('/api/session');
        if (!check.ok) return;
    } catch {
        // Offline: mantém tela aberta para tentar reconectar quando voltar
    }

    conectarSSE();
    sincronizarEstados();
}

function fazerLogout() {
    localStorage.removeItem('gate_token');
    if (evtSource) {
        evtSource.close();
        evtSource = null;
    }
    location.reload();
}

// --- CONTROLES DA PLANTA DE IRRIGAÇÃO (VÁLVULAS + MODAL TIMER) ---
function abrirModalValvula(idSetor) {
    valvulaSelecionadaId = idSetor;
    const estaAberta = estadoValvulas[idSetor] === true;
    const nomeBonito = NOMES_SETORES[idSetor] || idSetor;

    document.getElementById('modalValvTitulo').innerText = nomeBonito;
    const timerBox = document.getElementById('modalValvTimerBox');
    const btnConfirm = document.getElementById('btnConfirmarValvula');
    const iconEl = document.getElementById('modalValvIcon');
    const iconBox = document.getElementById('modalValvIconBox');
    const statusLabel = document.getElementById('modalValvStatus');

    if (estaAberta) {
        timerBox.style.display = 'none';
        statusLabel.innerText = "Status: Aberta (Irrigando)";
        statusLabel.style.color = "#10b981";
        iconEl.className = "ph ph-lock-open";
        iconBox.style.color = "#10b981";
        
        btnConfirm.className = "btn-device btn-off";
        btnConfirm.innerHTML = `<i class="ph ph-lock-key"></i> Fechar`;
    } else {
        timerBox.style.display = 'block';
        statusLabel.innerText = "Status: Fechada";
        statusLabel.style.color = "#94a3b8";
        iconEl.className = "ph ph-lock-key";
        iconBox.style.color = "#6366f1";

        btnConfirm.className = "btn-device btn-on";
        btnConfirm.innerHTML = `<i class="ph ph-lock-open"></i> Abrir`;
    }

    document.getElementById('valvula-modal').classList.remove('hidden');
    if (navigator.vibrate) navigator.vibrate(40);
}

function fecharValvulaModal() {
    document.getElementById('valvula-modal').classList.add('hidden');
    valvulaSelecionadaId = null;
}

async function executarAcaoModalValvula() {
    if (!valvulaSelecionadaId) return;
    
    const id = valvulaSelecionadaId;
    const estaAberta = estadoValvulas[id] === true;
    const minutos = document.getElementById('modalTempoValvula').value;
    const comando = estaAberta ? "FECHAR_VALVULA" : `ABRIR_VALVULA|${minutos}`;

    fecharValvulaModal();

    try {
        const res = await apiAuthFetch('/api/acionar', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ dispositivo: "valvula", subId: id, comando_customizado: comando })
        });
        if (res.ok) {
            showToast(estaAberta ? `Fechando ${NOMES_SETORES[id]}...` : `Abrindo ${NOMES_SETORES[id]} por ${minutos} min`, "info");
        }
    } catch (e) {
        showToast("Erro ao enviar comando da válvula", "error");
    }
}

function atualizarUIValvulaMapa(id, aberta, segRestantes = 0) {
    const capId = capitalize(id);
    const btn = document.getElementById(`btn${capId}`);
    const icon = document.getElementById(`icon${capId}`);
    const label = document.getElementById(`label${capId}`);
    if (!btn || !icon || !label) return;

    if (timersValvulas[id]) clearInterval(timersValvulas[id]);
    estadoValvulas[id] = aberta;

    if (aberta) {
        btn.classList.remove('fechada');
        icon.className = "ph ph-lock-open";

        let restante = parseInt(segRestantes || 0, 10);
        if (restante > 0) {
            const atualizarTextoTimer = () => {
                const m = Math.floor(restante / 60).toString().padStart(2, '0');
                const s = (restante % 60).toString().padStart(2, '0');
                label.innerText = `${NOMES_SETORES[id]} (${m}:${s})`;
            };
            atualizarTextoTimer();
            timersValvulas[id] = setInterval(() => {
                if (--restante <= 0) {
                    clearInterval(timersValvulas[id]);
                    label.innerText = NOMES_SETORES[id];
                } else {
                    atualizarTextoTimer();
                }
            }, 1000);
        } else {
            label.innerText = NOMES_SETORES[id];
        }
    } else {
        btn.classList.add('fechada');
        icon.className = "ph ph-lock-key";
        label.innerText = NOMES_SETORES[id];
    }
}

// --- CONTROLES PORTÃO ---
function checarModoNoturno() {
    const horaAtual = new Date().getHours();
    const isMadrugada = horaAtual >= 23 || horaAtual < 6;
    return isMadrugada && estadoAtual === "FECHADO";
}

async function abrirPortao() {
    if (checarModoNoturno()) {
        document.getElementById('night-modal').classList.remove('hidden');
        if(navigator.vibrate) navigator.vibrate([50, 50, 50]);
        return; 
    }
    executarAberturaPortao(false);
}

async function confirmarNightMode() {
    const passInput = document.getElementById('nightPassword').value;
    const btn = document.getElementById('btnConfirmNight');

    if (!passInput) return showToast("Digite a senha!", "error");

    btn.innerHTML = `<i class="ph ph-spinner ph-spin"></i> Verificando...`; 
    btn.disabled = true;

    try {
        const res = await apiAuthFetch('/api/verify-night', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password: passInput })
        });
        const data = await res.json();

        if (res.ok && data.success) {
            fecharNightModal();
            showToast("Verificação concluída. Abrindo...", "success");
            executarAberturaPortao(true);
        } else if (res.status !== 403) {
            showToast(data.error || "Senha Incorreta!", "error");
            if(navigator.vibrate) navigator.vibrate(200);
        } else {
            fecharNightModal();
        }
    } catch (e) {
        showToast("Erro de conexão", "error");
    }

    btn.innerHTML = `Confirmar <i class="ph ph-check-circle"></i>`; 
    btn.disabled = false;
    document.getElementById('nightPassword').value = ''; 
}

function fecharNightModal() {
    document.getElementById('night-modal').classList.add('hidden');
    document.getElementById('nightPassword').value = '';
}

async function executarAberturaPortao(nightVerified = false) {
    btnOpen.classList.add('active-power');
    if(navigator.vibrate) navigator.vibrate(50);
    setTimeout(() => btnOpen.classList.remove('active-power'), 300);

    gerenciarLogicaClique();
    
    try {
        const res = await apiAuthFetch('/api/acionar', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ dispositivo: "portao", nightVerified })
        });
        if (res.status === 403) {
            const data = await res.json();
            if (data?.error?.toLowerCase().includes('noturna')) {
                showToast(data.error || "Confirmação noturna necessária", "error");
            }
        }
    } catch (e) { showToast("Erro ao enviar comando", "error"); }
}

// --- CONTROLES BOMBA ---
function toggleModoBomba() {
    const modo = document.querySelector('input[name="modoBomba"]:checked').value;
    const divDescanso = document.getElementById('divTempoDescanso');
    divDescanso.style.display = (modo === 'intercalado') ? 'block' : 'none';
}

async function controlarBomba(comandoBase) {
    if(navigator.vibrate) navigator.vibrate(50);
    let comandoFinal = comandoBase;
    
    if (comandoBase === "LIGAR_BOMBA") {
        const tempoLigado = document.getElementById('tempoBomba').value;
        const modo = document.querySelector('input[name="modoBomba"]:checked').value;
        
        if (modo === "intercalado") {
            const tempoDesligado = document.getElementById('tempoDescanso').value;
            comandoFinal = `LIGAR_BOMBA|${tempoLigado}|${tempoDesligado}`;
            showToast("Iniciando ciclo intercalado...", "info");
        } else {
            comandoFinal = `LIGAR_BOMBA|${tempoLigado}|0`;
            showToast("Ligando bomba...", "info");
        }
    } else {
        showToast("Encerrando ciclo da bomba...", "info");
    }

    try {
        await apiAuthFetch('/api/acionar', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ dispositivo: "bomba", comando_customizado: comandoFinal })
        });
    } catch (e) { showToast("Erro ao comunicar com a bomba", "error"); }
}

function iniciarContagemBomba(segundosRestantes, tipo = "LIGADA") {
    if (bombaCountdownTimer) clearInterval(bombaCountdownTimer);
    
    tempoRestanteBomba = Number.isFinite(segundosRestantes) && segundosRestantes > 0 ? segundosRestantes : 0; 
    tipoContagemAtual = tipo;
    atualizarTextoContagem(); 
    
    bombaCountdownTimer = setInterval(() => {
        tempoRestanteBomba--;
        if (tempoRestanteBomba <= 0) {
            clearInterval(bombaCountdownTimer);
            const modo = document.querySelector('input[name="modoBomba"]:checked')?.value;
            if (tipoContagemAtual === "LIGADA" && modo === "intercalado") {
                const minPausa = parseInt(document.getElementById('tempoDescanso').value, 10) || 60;
                aplicarVisualBombaEspera(minPausa * 60);
            } else {
                document.getElementById('bombaStatusText').innerText = "Alternando...";
            }
        } else {
            atualizarTextoContagem();
        }
    }, 1000);
}

function aplicarVisualBombaEspera(segundos) {
    iniciarContagemBomba(segundos, "ESPERA");
    document.getElementById('bombaStatusText').style.color = "#f59e0b"; 
    document.getElementById('bombaIndicator').style.borderColor = "#f59e0b";
    document.getElementById('bombaIndicator').style.boxShadow = "0 0 20px rgba(245, 158, 11, 0.4)";
    document.getElementById('bombaIcon').className = "ph ph-timer";
    document.getElementById('bombaIcon').style.color = "#f59e0b";
}

function atualizarTextoContagem() {
    const min = Math.floor(tempoRestanteBomba / 60);
    const seg = tempoRestanteBomba % 60;
    const tempoFormatado = `${min.toString().padStart(2, '0')}:${seg.toString().padStart(2, '0')}`;
    
    if (tipoContagemAtual === "ESPERA") {
        document.getElementById('bombaStatusText').innerText = `Em Pausa (${tempoFormatado})`;
    } else {
        document.getElementById('bombaStatusText').innerText = `Ligada (${tempoFormatado})`;
    }
}

function pararContagemBomba() {
    if (bombaCountdownTimer) clearInterval(bombaCountdownTimer);
    document.getElementById('bombaStatusText').innerText = "Desligada (Ciclo Parado)";
    document.getElementById('bombaStatusText').style.color = "#94a3b8"; 
    document.getElementById('bombaIndicator').style.borderColor = "#333";
    document.getElementById('bombaIndicator').style.boxShadow = "none";
    document.getElementById('bombaIcon').className = "ph ph-power";
    document.getElementById('bombaIcon').style.color = "#555";
}

async function solicitarUpdate(dispositivo) {
    let nomeDispositivo = dispositivo === 'portao' ? 'Portão' : (dispositivo === 'bomba' ? 'Bomba' : 'Válvulas');
    if (!confirm(`⚠️ Confirmar atualização de Firmware: ${nomeDispositivo}?`)) return;
    
    const btnId = dispositivo === 'portao' ? 'btnUpdatePortao' : (dispositivo === 'bomba' ? 'btnUpdateBomba' : 'btnUpdateValvulas');
    const btn = document.getElementById(btnId);
    const textoOriginal = btn.innerHTML;
    
    btn.innerHTML = `<i class="ph ph-spinner ph-spin"></i> Enviando...`; 
    btn.disabled = true;
    
    try {
        const res = await apiAuthFetch('/api/admin/update', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ dispositivo: dispositivo })
        });
        if (res.ok) {
            showToast(`Update ${nomeDispositivo} solicitado!`, "info");
        } else {
            btn.innerHTML = textoOriginal;
            btn.disabled = false;
        }
    } catch (e) {
        btn.innerHTML = textoOriginal;
        btn.disabled = false;
        showToast("Erro de conexão.", "error");
    }
}

// --- LÓGICA DE MOVIMENTO PORTÃO ---
function gerenciarLogicaClique() {
    if (estadoAtual === "ABRINDO" || estadoAtual === "FECHANDO") {
        ultimaDirecao = estadoAtual;
        pararAnimacao();
    } else if (estadoAtual === "PARADO") {
        if (ultimaDirecao === "ABRINDO") iniciarAnimacao("FECHANDO");
        else iniciarAnimacao("ABRINDO");
    } else if (estadoAtual === "FECHADO") {
        iniciarAnimacao("ABRINDO");
    } else if (estadoAtual === "ABERTO") {
        iniciarAnimacao("FECHANDO");
    } else {
        iniciarAnimacao("ABRINDO");
    }
}

function iniciarAnimacao(novoEstado) {
    if (timerMovimento) clearTimeout(timerMovimento);
    
    estadoAtual = novoEstado;
    ultimaDirecao = novoEstado; 
    
    let texto = novoEstado === "ABRINDO" ? "Abrindo... (15s)" : "Fechando... (15s)";
    let cor = "#f59e0b"; 
    let icone = novoEstado === "ABRINDO" ? "ph-arrows-out-line-vertical" : "ph-arrows-in-line-vertical";
    
    atualizarUI(texto, cor, icone, true);
    
    timerMovimento = setTimeout(() => {
        if (novoEstado === "ABRINDO") finalizarEstado("ABERTO");
        else if (novoEstado === "FECHANDO") finalizarEstado("FECHADO");
    }, TEMPO_CICLO);
}

function pararAnimacao() {
    if (timerMovimento) clearTimeout(timerMovimento);
    estadoAtual = "PARADO";
    atualizarUI("Parado ✋", "#94a3b8", "ph-hand-palm", false);
}

function finalizarEstado(estadoFinal) {
    estadoAtual = estadoFinal;
    if (estadoFinal === "ABERTO") { 
        atualizarUI("Aberto", "#ef4444", "ph-lock-open"); 
        ultimaDirecao = "ABRINDO"; 
    } else { 
        atualizarUI("Fechado", "#10b981", "ph-lock-key"); 
        ultimaDirecao = "FECHANDO"; 
    }
}

function atualizarUI(texto, cor, iconeNome, pulsando = false) {
    statusText.innerText = texto; 
    statusText.style.color = cor;
    statusIndicator.style.borderColor = cor;
    statusIndicator.style.boxShadow = `0 0 20px ${cor}40`;
    statusIcon.className = `ph ${iconeNome}`;
    statusIcon.style.color = cor;
    
    if (pulsando) statusIndicator.classList.add('pulsing');
    else statusIndicator.classList.remove('pulsing');
}

function reativarBotoesUpdate() {
    const btnPortao = document.getElementById('btnUpdatePortao');
    const btnBomba = document.getElementById('btnUpdateBomba');
    const btnValvulas = document.getElementById('btnUpdateValvulas');
    if (btnPortao) { btnPortao.innerHTML = `<i class="ph ph-garage"></i> Atualizar Portão`; btnPortao.disabled = false; }
    if (btnBomba) { btnBomba.innerHTML = `<i class="ph ph-drop"></i> Atualizar Bomba`; btnBomba.disabled = false; }
    if (btnValvulas) { btnValvulas.innerHTML = `<i class="ph ph-plant"></i> Atualizar Válvulas`; btnValvulas.disabled = false; }
}

function capitalize(s) {
    return s.charAt(0).toUpperCase() + s.slice(1);
}

// --- SSE EVENTOS ---
function conectarSSE() {
    const token = localStorage.getItem('gate_token');
    if (!token) return;

    if (sseReconnectTimer) {
        clearTimeout(sseReconnectTimer);
        sseReconnectTimer = null;
    }
    if (evtSource) {
        evtSource.close();
        evtSource = null;
    }

    evtSource = new EventSource(`/events?token=${encodeURIComponent(token)}`);

    evtSource.onerror = async () => {
        if (evtSource) {
            evtSource.close();
            evtSource = null;
        }
        if (!localStorage.getItem('gate_token')) return;

        try {
            const check = await apiAuthFetch('/api/session');
            if (!check.ok) return;
        } catch {
            // Offline ou erro temporário: tenta reconectar depois
        }

        if (!sseReconnectTimer && navigator.onLine) {
            sseReconnectTimer = setTimeout(() => {
                sseReconnectTimer = null;
                conectarSSE();
            }, 3000);
        }
    };
    
    evtSource.onmessage = function(event) {
        const msg = event.data;
        
        if (msg.startsWith("BOMBA_LIGADA")) {
            let partes = msg.split("|");
            let tempoAtivo = parseInt(partes[1], 10) || 15;
            let segundosParaContar = (partes.length > 2 && !isNaN(parseInt(partes[2], 10))) 
                ? parseInt(partes[2], 10) 
                : tempoAtivo * 60;

            iniciarContagemBomba(segundosParaContar, "LIGADA");
            
            document.getElementById('bombaStatusText').style.color = "#10b981"; 
            document.getElementById('bombaIndicator').style.borderColor = "#10b981";
            document.getElementById('bombaIndicator').style.boxShadow = "0 0 20px rgba(16, 185, 129, 0.4)";
            document.getElementById('bombaIcon').className = "ph ph-drop";
            document.getElementById('bombaIcon').style.color = "#10b981";
            verificarFimUpdate();
        }
        else if (msg.startsWith("VALVULA|")) {
            const [, id, status, , segRestantes] = msg.split('|');
            if (status === "ABERTA") {
                atualizarUIValvulaMapa(id, true, segRestantes);
            } else if (status === "FECHADA") {
                atualizarUIValvulaMapa(id, false, 0);
            }
            verificarFimUpdate();
        }
        else if (msg.startsWith("BOMBA_ESPERA")) {
            let partes = msg.split("|");
            let tempoPausa = parseInt(partes[1], 10) || parseInt(document.getElementById('tempoDescanso').value, 10) || 60;
            let segundosRestantes = (partes.length > 2 && !isNaN(parseInt(partes[2], 10))) 
                ? parseInt(partes[2], 10) 
                : tempoPausa * 60;

            aplicarVisualBombaEspera(segundosRestantes);
            verificarFimUpdate();
        }
        else if (msg === "BOMBA_DESLIGADA") {
            pararContagemBomba();
            verificarFimUpdate(); 
        }
        else if(msg === "ESTADO_REAL_FECHADO") {
            if (timerMovimento) clearTimeout(timerMovimento);
            finalizarEstado("FECHADO");
            verificarFimUpdate();
        } 
        else if (msg === "ESTADO_REAL_ABERTO") {
            if (timerMovimento) return; 
            if (estadoAtual !== "PARADO") finalizarEstado("ABERTO");
            verificarFimUpdate();
        }
        else if (msg === "PORTAO_STATUS_ATUALIZANDO_SISTEMA" || msg === "STATUS_ATUALIZANDO_BOMBA") {
             emProcessoDeUpdate = true;
             progressContainer.classList.remove('hidden');
             if (progressLabel) progressLabel.innerText = msg.includes("BOMBA") ? "Baixando Firmware Bomba..." : "Baixando Firmware Portão...";
             showToast("Firmware atualizando...", "info");
        }
        else if (msg === "PORTAO_ERRO_ATUALIZACAO" || msg === "ERRO_ATUALIZACAO_BOMBA") {
            emProcessoDeUpdate = false;
            progressContainer.classList.add('hidden');
            showToast("Erro na atualização!", "error");
            reativarBotoesUpdate();
        }
    };
}

function verificarFimUpdate() {
    if (emProcessoDeUpdate) {
        emProcessoDeUpdate = false;
        showToast("Firmware atualizado!", "success");
        progressContainer.classList.add('hidden');
        reativarBotoesUpdate();
        updateSuccessCheck.classList.remove('hidden');
        setTimeout(() => updateSuccessCheck.classList.add('hidden'), 5000);
    }
}