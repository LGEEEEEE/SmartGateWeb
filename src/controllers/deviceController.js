// src/controllers/deviceController.js
const { publishCommand } = require('../services/mqttService');
const store = require('../config/store');

const acionar = (req, res) => {
    const usuarioNome = (req.user && req.user.user) ? req.user.user : (req.user || "Usuário");
    const userAgent = req.headers['user-agent'] || "";
    const subId = req.body.subId || null;
    let device = "PC";
    if (userAgent.includes("Android")) device = "Android";
    else if (userAgent.includes("iPhone")) device = "iPhone";

    const dispositivo = req.body.dispositivo || "portao";
    const acao = req.body.comando_customizado || "ABRIR_PORTAO_AGORA";

    // Regra de segurança noturna: Horário de Brasília + Portão FECHADO
    const horaBrasilia = parseInt(new Intl.DateTimeFormat('pt-BR', {
        timeZone: 'America/Sao_Paulo',
        hour: 'numeric',
        hour12: false
    }).format(new Date()), 10);

    const isMadrugada = horaBrasilia >= 23 || horaBrasilia < 6;
    const portaoEstaFechado = store.ultimoEstadoPortao === "ESTADO_REAL_FECHADO";

    if (dispositivo === "portao" && isMadrugada && portaoEstaFechado && acao !== "CHECAR_STATUS" && !req.body.nightVerified) {
        return res.status(403).json({ error: "Abertura noturna requer confirmação de senha noturna." });
    }

    if (dispositivo === "valvula") {
        publishCommand("valvula", acao, subId);
        console.log(`🚿 Comando Válvula [${subId}]: [${acao}] por ${usuarioNome} (${device})`);
    } else if (dispositivo === "bomba") {
        publishCommand("bomba", acao);
        console.log(`💧 Comando Bomba: [${acao}] por ${usuarioNome} (${device})`);
    } else {
        const payload = `${acao}|${usuarioNome}|${device}`;
        publishCommand("portao", payload);
        console.log(`📤 Comando Portão: [${acao}] de: ${usuarioNome} (${device})`);
    }

    res.json({ success: true });
};

const updateFirmware = (req, res) => {
    const dispositivo = req.body.dispositivo;

    if (dispositivo === "valvulas_todas") {
        console.log("\n🚀 OTA SIMULTÂNEO PARA AS 5 VÁLVULAS SOLICITADO\n");
        publishCommand("valvula", "ATUALIZAR_FIRMWARE", "todas");
    } else if (dispositivo === "bomba") {
        console.log("\n🚀 OTA BOMBA SOLICITADO\n");
        publishCommand("bomba", "ATUALIZAR_FIRMWARE");
    } else {
        console.log("\n🚀 OTA PORTÃO SOLICITADO\n");
        publishCommand("portao", "ATUALIZAR_FIRMWARE");
    }

    res.json({ success: true });
};

module.exports = { acionar, updateFirmware };