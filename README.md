# gestao-servicos-dcco

## Pesquisa de satisfação pública (`avaliacao/`)

Página aberta, sem login, para o cliente avaliar o atendimento da DCCO.
Endereço oficial: `https://pesquisadcco.github.io/` (repositório pesquisadcco/pesquisadcco.github.io). Esta pasta só redireciona para lá quem tiver o link antigo.

Parâmetros opcionais do link (todos editáveis pelo cliente quando aparecem na tela):

| Parâmetro | O que preenche |
|---|---|
| `cliente` (ou `c`) | Nome do cliente / empresa |
| `servico` (ou `s`) | Serviço ou equipamento |
| `os` | Número da OS (somado ao campo serviço) |
| `data` (ou `d`) | Data do serviço |
| `unidade` (ou `u`) | Unidade DCCO |
| `id` (ou `ref`) | Referência do envio no painel |
| `to` | WhatsApp da DCCO para o botão de contato depois da resposta |

Sem parâmetros, o cliente digita o próprio nome e o serviço.

As respostas vão para a função pública do Kapso `pesquisa-satisfacao-dcco` (só grava) e ficam no KV do projeto.
O painel **Gestão Serviços DCCO** (aba NPS) lê pela função privada `pesquisa-satisfacao-dcco-respostas`.
