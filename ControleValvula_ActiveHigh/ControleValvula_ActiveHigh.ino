#include <ESP8266WiFi.h>
#include <WiFiClientSecure.h>
#include <PubSubClient.h>
#include <ESP8266httpUpdate.h> 
#include "secrets.h" 

// =========================================================================
// MUDE APENAS ESTE ID PARA CADA UMA DAS 5 PLACAS ANTES DE GRAVAR:
// Opções exatas do mapa: "acerola", "palmeiras", "lateral", "escadas", "caixa"
// =========================================================================
#define VALVULA_ID "palmeiras" 

#define URL_FIRMWARE "https://raw.githubusercontent.com/LGEEEEEE/SmartGateWeb/main/ControleValvula/build/esp8266.esp8266.generic/ControleValvula.ino.bin"

String topicCmd = String("projeto_LG/casa/valvulas/") + VALVULA_ID + "/cmd";
String topicCmdTodas = "projeto_LG/casa/valvulas/todas/cmd";
String topicStatus = String("projeto_LG/casa/valvulas/") + VALVULA_ID + "/status";

// --- CONFIGURAÇÃO DE HARDWARE (PLACA v1.0 - ACTIVE-HIGH NO GPIO 3 / RX) ---
const int PINO_RELE = 3; // GPIO 3 (RX) com jumper soldado na placa
#define VALVULA_ABERTA HIGH
#define VALVULA_FECHADA LOW

// --- CONTROLE DE TEMPO (SEGURANÇA CONTRA SUPERAQUECIMENTO) ---
bool valvulaAberta = false;
unsigned long tempoMaximoAberta = 0; 
int tempoMinutosAtual = 0;
unsigned long tempoInicio = 0;

// --- TELEMETRIA PERIÓDICA (IGUAL À BOMBA) ---
unsigned long ultimoEnvioTelemetria = 0;
const unsigned long INTERVALO_TELEMETRIA = 5000; // Envia a cada 5 segundos

const int MAX_TENTATIVAS_MQTT = 15;
int tentativasFalhas = 0;           

WiFiClientSecure espClient;
PubSubClient client(espClient);

void publicarEstado() {
  if (valvulaAberta) {
    unsigned long decorrido = millis() - tempoInicio;
    unsigned long restante = (tempoMaximoAberta > decorrido) ? (tempoMaximoAberta - decorrido) / 1000 : 0;
    
    // Formato: VALVULA|acerola|ABERTA|10|595
    String payload = String("VALVULA|") + VALVULA_ID + "|ABERTA|" + String(tempoMinutosAtual) + "|" + String(restante);
    client.publish(topicStatus.c_str(), payload.c_str(), true);
    Serial.println("[STATUS] " + payload);
  } else {
    String payload = String("VALVULA|") + VALVULA_ID + "|FECHADA";
    client.publish(topicStatus.c_str(), payload.c_str(), true);
    Serial.println("[STATUS] " + payload);
  }
}

void acionarReleFisico(bool abrir) {
  // Active-HIGH (Placa v1.0): HIGH atraca o relé (abre válvula), LOW desatraca (fecha válvula)
  pinMode(PINO_RELE, OUTPUT);
  if (abrir) {
    digitalWrite(PINO_RELE, VALVULA_ABERTA);
  } else {
    digitalWrite(PINO_RELE, VALVULA_FECHADA);
  }
}

void abrirValvula(int minutos) {
  if (minutos <= 0) minutos = 10;
  if (minutos > 60) minutos = 60;

  tempoMinutosAtual = minutos;
  tempoMaximoAberta = minutos * 60UL * 1000UL;
  valvulaAberta = true;
  tempoInicio = millis();
  ultimoEnvioTelemetria = millis();
  
  acionarReleFisico(true);
  publicarEstado();
}

void fecharValvula() {
  valvulaAberta = false;
  acionarReleFisico(false);
  publicarEstado();
}

void realizarUpdateFirmware() {
  if (valvulaAberta) fecharValvula();

  String msgUpd = String("VALVULA|") + VALVULA_ID + "|ATUALIZANDO";
  client.publish(topicStatus.c_str(), msgUpd.c_str(), true);
  
  WiFiClientSecure clientOTA;
  clientOTA.setInsecure();
  t_httpUpdate_return ret = ESPhttpUpdate.update(clientOTA, URL_FIRMWARE);

  if (ret == HTTP_UPDATE_FAILED) {
    String msgErr = String("VALVULA|") + VALVULA_ID + "|ERRO_UPDATE";
    client.publish(topicStatus.c_str(), msgErr.c_str(), true);
  }
}

void setup_wifi() {
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  int tentativas = 0;
  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    if (++tentativas > 60) ESP.restart();
  }
}

void callback(char* topic, byte* payload, unsigned int length) {
  String mensagem = "";
  for (int i = 0; i < length; i++) mensagem += (char)payload[i];
  
  if (mensagem.startsWith("ABRIR_VALVULA")) {
    int minutos = 10;
    int idx = mensagem.indexOf('|');
    if (idx > 0) minutos = mensagem.substring(idx + 1).toInt();
    abrirValvula(minutos);
  } 
  else if (mensagem == "FECHAR_VALVULA") {
    fecharValvula();
  }
  else if (mensagem == "CHECAR_STATUS") {
    publicarEstado();
  }
  else if (mensagem == "ATUALIZAR_FIRMWARE") {
    realizarUpdateFirmware();
  }
}

void reconnect() {
  if (!client.connected()) {
    String clientId = String("ESP01S_VALV_") + VALVULA_ID + "_" + String(random(0xffff), HEX);
    if (client.connect(clientId.c_str(), MQTT_USER, MQTT_PASS)) {
      tentativasFalhas = 0;
      client.subscribe(topicCmd.c_str());
      client.subscribe(topicCmdTodas.c_str());
      publicarEstado(); 
    } else {
      if (++tentativasFalhas >= MAX_TENTATIVAS_MQTT) ESP.restart();
      delay(5000);
    }
  }
}

void setup() {
  // Define nível BAIXO (válvula fechada na placa v1.0) ANTES de configurar como saída
  digitalWrite(PINO_RELE, VALVULA_FECHADA);
  pinMode(PINO_RELE, OUTPUT);

  // Libera o pino RX (GPIO 3) para funcionar como saída digital do relé, mantendo o TX para debug
  Serial.begin(115200, SERIAL_8N1, SERIAL_TX_ONLY);

  setup_wifi();
  espClient.setInsecure(); 
  client.setServer(MQTT_SERVER, MQTT_PORT);
  client.setCallback(callback);
}

void loop() {
  if (!client.connected()) reconnect();
  client.loop();

  if (valvulaAberta) {
    unsigned long agora = millis();

    if (agora - tempoInicio >= tempoMaximoAberta) {
      Serial.println("[TIMER] Tempo limite atingido. Fechando válvula.");
      fecharValvula();
    } 
    else if (agora - ultimoEnvioTelemetria >= INTERVALO_TELEMETRIA) {
      ultimoEnvioTelemetria = agora;
      publicarEstado();
    }
  }
}