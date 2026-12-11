# MarcaTempo

Extensão do Google Chrome (Manifest V3) para gerar e publicar automaticamente capítulos e marcações de tempo nos comentários de audiobooks e vídeos longos do YouTube usando IA (Google Gemini).

## Funcionalidades

- **Extração automática de contexto:** coleta título, descrição, duração e transcrição/legendas disponíveis do vídeo ativo no YouTube (`https://www.youtube.com/watch*`).
- **Geração de capítulos com IA (multi-provedor):** compatível com Google Gemini, OpenAI, Anthropic (Claude), Groq, OpenRouter e qualquer endpoint compatível com OpenAI (como DeepSeek, Mistral ou Ollama local), com teto de até `8.192` tokens de saída para marcações detalhadas.
- **Publicação automática nos comentários:** preenche e envia o comentário diretamente na seção de comentários do vídeo (quando o usuário está autenticado no YouTube).
- **Acompanhamento em tempo real:** destaca o título do vídeo em processamento e exibe no popup cada etapa (*Extraindo transcrição do vídeo...*, *Gerando capítulos com IA...*, *Publicando comentário no YouTube...*, *Concluído!*), além de pré-visualização com botão para copiar.
- **Estimativa de uso gratuito:** a página de configurações exibe a estimativa diária de gerações para cada provedor gratuito (Gemini, OpenRouter `:free`, Groq e modelos locais).
- **Armazenamento local seguro:** as configurações e a chave de API são salvas exclusivamente no navegador via `chrome.storage.local`.

## Estrutura do Projeto

```text
MarcaTempo/
├── icons/
│   ├── icon.svg
│   ├── icon16.png
│   ├── icon48.png
│   └── icon128.png
├── background.js      # Service worker que orquestra o fluxo e chama a API do Gemini
├── content.js         # Extração de dados/transcrição e publicação do comentário no YouTube
├── manifest.json      # Configuração da extensão (Manifest V3)
├── options.css        # Estilos da página de configurações
├── options.html       # Página de configurações da chave de API
├── options.js         # Leitura/gravação da chave em chrome.storage.local
├── popup.css          # Estilos do popup
├── popup.html         # Interface do popup da extensão
└── popup.js           # Lógica de interação e status em tempo real no popup
```

## Instalação (Modo Desenvolvedor)

1. Clone ou baixe este repositório:
   ```bash
   git clone https://github.com/renanphilipe/marcatempo.git
   ```
2. Abra o Google Chrome e acesse `chrome://extensions`.
3. Ative a opção **Modo do desenvolvedor** no canto superior direito.
4. Clique em **Carregar sem compactação** e selecione a pasta `MarcaTempo`.

## Configuração e Uso

1. Clique no ícone da extensão **MarcaTempo** na barra do navegador e clique no botão de engrenagem (**⚙️**) para abrir as configurações.
2. Escolha o provedor de IA desejado (Gemini, OpenAI, Anthropic, Groq, OpenRouter ou Personalizado), informe o modelo e cole sua chave de API, clicando em **Salvar Chave**.
3. Acesse qualquer vídeo no YouTube (`https://www.youtube.com/watch...`) com sua conta conectada.
4. Abra o popup da extensão e clique em **Gerar e Comentar Tempos**.

## Licença

Consulte o arquivo [LICENSE](LICENSE) para mais informações.
