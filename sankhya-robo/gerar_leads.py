"""Gera/atualiza a planilha LEADS DCCO.xlsx (2 abas: Clientes Internos e Clientes Externos).

Uso: python3 gerar_leads.py <base_mensal.xlsx> <pmp.xlsx> <saida.xlsx> [leads_atual.xlsx]

Clientes Internos (dados reais do Sankhya, sem inventar):
  - PMP finalizado sem renovação: contrato Finalizado e a série do equipamento sem contrato Em andamento
  - PMP em negociação: Status Contrato = Em Negociação
  - Cliente novo: 1ª compra nos últimos 3 meses
  - Queda de compra: comprou nos últimos 6 meses, mas últimos 12m < 70% dos 12m anteriores (anteriores >= R$ 5 mil)
  - Inativo: sem compra nos últimos 6 meses e comprou >= R$ 5 mil no período da base
Com leads_atual: mantém Data de Entrada, Consultor, Status do Lead, Próximo Contato e Observações
de cada ID já existente, mantém leads já trabalhados que deixaram de se encaixar na regra e
copia a aba Clientes Externos inteira (ela é alimentada por fora: Meta, WhatsApp, site etc.).
"""
import sys
import warnings
from datetime import date

import pandas as pd
from openpyxl import Workbook, load_workbook
from openpyxl.formatting.rule import FormulaRule
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation

warnings.filterwarnings('ignore')
BASE, PMP, SAIDA = sys.argv[1], sys.argv[2], sys.argv[3]
ATUAL = sys.argv[4] if len(sys.argv) > 4 else None
HOJE = date.today()

STATUS = ['Novo', 'Em contato', 'Proposta enviada', 'Ganho', 'Perdido']
ORIGENS = ['Meta - Facebook', 'Meta - Instagram', 'WhatsApp', 'Telefone', 'Site / Google', 'Indicação', 'Outros']
INT_COLS = ['ID Lead', 'Data de Entrada', 'Tipo de Lead', 'Empresa', 'Cód. Parceiro', 'Cliente', 'CPF/CNPJ',
            'Cidade', 'UF', 'Atividade', 'Última Compra', 'Fat. Últimos 12m', 'Fat. 12m Anteriores', 'Variação %',
            'Contrato PMP', 'Equipamento', 'Status PMP', 'Consultor', 'Status do Lead', 'Próximo Contato', 'Observações']
EXT_COLS = ['ID Lead', 'Data de Entrada', 'Origem', 'Nome', 'Empresa / Razão Social', 'CPF/CNPJ', 'Telefone',
            'WhatsApp', 'E-mail', 'Cidade', 'UF', 'Interesse', 'Campanha / Anúncio', 'Consultor',
            'Status do Lead', 'Próximo Contato', 'Observações']
MANTER = ['Data de Entrada', 'Consultor', 'Status do Lead', 'Próximo Contato', 'Observações']


def mes_label(m):
    return f'{m[5:7]}/{m[:4]}' if isinstance(m, str) and len(m) >= 7 else ''


# ---------- compras (Base Mensal) ----------
b = pd.read_excel(BASE, sheet_name='Base', dtype={'Mês': str, 'CPF/CNPJ': str})
piv = b.pivot_table(index='Cód. Parc.', columns='Mês', values='Valor Acumulado', aggfunc='sum', fill_value=0)
meses = sorted(piv.columns)
mes_atual = f'{HOJE.year}-{HOJE.month:02d}'
fechados = [m for m in meses if m < mes_atual]
u12, a12 = fechados[-12:], fechados[-24:-12]
ult6 = [m for m in meses if m >= fechados[-6]]
ult3 = [m for m in meses if m >= fechados[-3]]
pos = piv > 0
primeira = pos.idxmax(axis=1)
ultima = pos.apply(lambda r: r[r].index.max(), axis=1)
s12, s12a, tot = piv[u12].sum(axis=1), piv[a12].sum(axis=1), piv.sum(axis=1)
ativo6 = pos[ult6].any(axis=1)
info = b.sort_values('Mês').groupby('Cód. Parc.').last()

linhas = []


def add_cli(cod, tipo):
    i = info.loc[cod]
    var = (s12[cod] / s12a[cod] - 1) if s12a[cod] else None
    linhas.append({'ID Lead': f'{tipo.split()[0].upper()}-{cod}', 'Tipo de Lead': tipo, 'Cód. Parceiro': int(cod),
                   'Cliente': i['Parceiro'], 'CPF/CNPJ': i['CPF/CNPJ'], 'Cidade': i['Nome da Cidade'], 'UF': i['UF'],
                   'Atividade': i['Atividade'], 'Última Compra': mes_label(ultima[cod]),
                   'Fat. Últimos 12m': round(float(s12[cod]), 2), 'Fat. 12m Anteriores': round(float(s12a[cod]), 2),
                   'Variação %': round(var, 4) if var is not None else None})


for cod in piv.index[primeira.isin(ult3)]:
    add_cli(cod, 'Cliente novo')
for cod in piv.index[ativo6 & (s12a >= 5000) & (s12 < 0.7 * s12a)]:
    add_cli(cod, 'Queda de compra')
for cod in piv.index[~ativo6 & (tot >= 5000)]:
    add_cli(cod, 'Inativo')

# ---------- PMP ----------
p = pd.read_excel(PMP)
p['_dt'] = pd.to_datetime(p['Dt.Contrato'], dayfirst=True, errors='coerce')
em_and = set(p.loc[p['Status Contrato'] == 'Em andamento', 'Série Eq.'].dropna())
fin = p[(p['Status Contrato'] == 'Finalizado') & ~p['Série Eq.'].isin(em_and)]
fin = fin.sort_values('_dt').groupby(fin['Série Eq.'].fillna(fin['Contrato'].astype(str))).tail(1)
neg = p[p['Status Contrato'] == 'Em Negociação']
for df, tipo in ((fin, 'PMP finalizado sem renovação'), (neg, 'PMP em negociação')):
    for _, r in df.iterrows():
        cod = r['Cód.Parceiro']
        i = info.loc[cod] if cod in info.index else None
        serie = str(r['Série Eq.']).strip() if pd.notna(r['Série Eq.']) else 'SEM-SERIE'
        linhas.append({'ID Lead': f'PMP-{int(r["Contrato"])}-{serie}', 'Tipo de Lead': tipo,
                       'Empresa': int(r['Empresa']) if pd.notna(r['Empresa']) else None,
                       'Cód. Parceiro': int(cod), 'Cliente': r['Parceiro'],
                       'CPF/CNPJ': i['CPF/CNPJ'] if i is not None else None, 'Cidade': r['Cidade'], 'UF': r['UF'],
                       'Atividade': i['Atividade'] if i is not None else None,
                       'Última Compra': mes_label(ultima.get(cod)) if cod in ultima.index else '',
                       'Fat. Últimos 12m': round(float(s12.get(cod, 0)), 2),
                       'Fat. 12m Anteriores': round(float(s12a.get(cod, 0)), 2),
                       'Contrato PMP': int(r['Contrato']),
                       'Equipamento': ' - '.join(str(x) for x in (r['Série Eq.'], r['Descrição']) if pd.notna(x)),
                       'Status PMP': f'{r["Status Contrato"]} (contrato {r["_dt"]:%d/%m/%Y})' if pd.notna(r['_dt']) else r['Status Contrato'],
                       'Consultor': r['Apelido']})

internos = pd.DataFrame(linhas, columns=INT_COLS).drop_duplicates('ID Lead')
externos = pd.DataFrame(columns=EXT_COLS)

# ---------- preservar o que o consultor preencheu ----------
if ATUAL:
    ant = pd.read_excel(ATUAL, sheet_name='Clientes Internos', dtype={'ID Lead': str})
    ant = ant.dropna(how='all')
    ant = ant[ant['ID Lead'].notna()].drop_duplicates('ID Lead', keep='last').set_index('ID Lead')
    for col in MANTER:
        m = internos['ID Lead'].map(ant[col]) if col in ant.columns else None
        if m is not None:
            internos[col] = m.where(m.notna(), internos[col])
    trabalhados = ant[~ant.index.isin(internos['ID Lead']) & ant['Status do Lead'].notna()
                      & ~ant['Status do Lead'].isin(['Novo'])].reset_index()
    internos = pd.concat([internos, trabalhados[[c for c in INT_COLS if c in trabalhados.columns]]], ignore_index=True)
    externos = pd.read_excel(ATUAL, sheet_name='Clientes Externos')
    externos = externos.reindex(columns=EXT_COLS).dropna(how='all')
internos['Data de Entrada'] = pd.to_datetime(internos['Data de Entrada'], errors='coerce').fillna(pd.Timestamp(HOJE))
internos['Status do Lead'] = internos['Status do Lead'].fillna('Novo')
ordem = {'PMP em negociação': 0, 'PMP finalizado sem renovação': 1, 'Queda de compra': 2, 'Cliente novo': 3, 'Inativo': 4}
internos = internos.sort_values(['Tipo de Lead', 'Fat. 12m Anteriores'], key=lambda s: s.map(ordem) if s.name == 'Tipo de Lead' else -s.fillna(0))

# ---------- gravar ----------
wb = Workbook()
wb.remove(wb.active)
for nome, df, cols, cor, extra in (('Clientes Internos', internos, INT_COLS, '1F6B3A', 0),
                                    ('Clientes Externos', externos, EXT_COLS, '1F4E79', 1000)):
    ws = wb.create_sheet(nome)
    ws.append(cols)
    for r in df.itertuples(index=False):
        ws.append([None if (isinstance(v, float) and pd.isna(v)) or v is pd.NaT else v for v in r])
    n = max(ws.max_row, 2) + extra
    for c, h in enumerate(cols, start=1):
        cel = ws.cell(row=1, column=c)
        cel.font = Font(bold=True, color='FFFFFF')
        cel.fill = PatternFill('solid', fgColor=cor)
        cel.alignment = Alignment(horizontal='center', vertical='center', wrap_text=True)
        ws.column_dimensions[get_column_letter(c)].width = {'Cliente': 40, 'Nome': 30, 'Equipamento': 40, 'Observações': 40,
                                                            'Empresa / Razão Social': 30, 'Tipo de Lead': 26}.get(h, 15)
    ws.row_dimensions[1].height = 32
    ws.freeze_panes = 'C2'
    ws.auto_filter.ref = f'A1:{get_column_letter(len(cols))}{n}'
    L = {h: get_column_letter(i) for i, h in enumerate(cols, start=1)}
    dv = DataValidation(type='list', formula1='"' + ','.join(STATUS) + '"', allow_blank=True)
    dv.add(f'{L["Status do Lead"]}2:{L["Status do Lead"]}{n}')
    ws.add_data_validation(dv)
    if 'Origem' in L:
        dv2 = DataValidation(type='list', formula1='"' + ','.join(ORIGENS) + '"', allow_blank=True)
        dv2.add(f'{L["Origem"]}2:{L["Origem"]}{n}')
        ws.add_data_validation(dv2)
    for rr in range(2, n + 1):
        for h in ('Data de Entrada', 'Próximo Contato'):
            ws[f'{L[h]}{rr}'].number_format = 'DD/MM/YYYY'
        for h in ('Fat. Últimos 12m', 'Fat. 12m Anteriores'):
            if h in L:
                ws[f'{L[h]}{rr}'].number_format = '#,##0.00'
        if 'Variação %' in L:
            ws[f'{L["Variação %"]}{rr}'].number_format = '0%'
    pc, st = L['Próximo Contato'], L['Status do Lead']
    aberto = f'AND(${st}2<>"Ganho",${st}2<>"Perdido")'
    ws.conditional_formatting.add(f'{pc}2:{pc}{n}', FormulaRule(formula=[f'AND({pc}2<>"",{pc}2<TODAY(),{aberto})'],
                                                                fill=PatternFill('solid', fgColor='F8CBAD')))
    ws.conditional_formatting.add(f'{pc}2:{pc}{n}', FormulaRule(formula=[f'AND({pc}2<>"",{pc}2=TODAY(),{aberto})'],
                                                                fill=PatternFill('solid', fgColor='FFE699')))
wb.save(SAIDA)
print(f'{SAIDA}: internos={len(internos)} externos={len(externos)}')
print(internos['Tipo de Lead'].value_counts().to_string())
