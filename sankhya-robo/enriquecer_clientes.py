"""Recria a planilha completa "CLIENTES - Base Mensal Sankhya" a partir da aba Base.

Uso: python3 enriquecer_clientes.py <base_consolidada.xlsx> <FATURAMENTO.xlsx> <saida.xlsx>

Abas geradas (na ordem): Clientes, Top 30 por Unidade, Deixaram de Comprar,
Evolução Mensal, Resumo por Mês, Base, Legenda. As regras são as da aba Legenda.
"""
import sys
import warnings
from datetime import datetime
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd

warnings.filterwarnings('ignore')
BASE, FAT, SAIDA = sys.argv[1], sys.argv[2], sys.argv[3]
AGORA = datetime.now(ZoneInfo('America/Sao_Paulo'))
MES_ATUAL = f'{AGORA.year}-{AGORA.month:02d}'

b = pd.read_excel(BASE, sheet_name='Base', dtype={'Mês': str, 'CPF/CNPJ': str})
b['Valor Acumulado'] = pd.to_numeric(b['Valor Acumulado'], errors='coerce').fillna(0.0)
piv = b.pivot_table(index='Cód. Parc.', columns='Mês', values='Valor Acumulado', aggfunc='sum', fill_value=0.0)
meses = sorted(piv.columns)
fechados = [m for m in meses if m < MES_ATUAL]
REF = fechados[-1]                       # último mês fechado
ult3, ant3 = fechados[-3:], fechados[-6:-3]
ult6, ant6 = fechados[-6:], fechados[-12:-6]
u12 = fechados[-12:]
pos = piv > 0                            # compra = mês com faturamento > 0


def idx(m):
    return int(m[:4]) * 12 + int(m[5:7]) - 1


info = b.sort_values('Mês').groupby('Cód. Parc.').last()
c = pd.DataFrame(index=piv.index)
c['Parceiro'] = info['Parceiro']
c['CPF/CNPJ'] = info['CPF/CNPJ'].astype(str).str.replace(r'\.0$', '', regex=True)
c['Tipo'] = np.where(c['CPF/CNPJ'].str.len() >= 12, 'PJ', 'PF')
c['Cidade'], c['UF'], c['Atividade'] = info['Nome da Cidade'], info['UF'], info['Atividade']
compras = pos.apply(lambda r: list(r[r].index), axis=1)
c['Primeira compra'] = compras.map(lambda l: l[0] if l else None)
c['Última compra'] = compras.map(lambda l: l[-1] if l else None)
c['Meses sem comprar'] = c['Última compra'].map(lambda m: max(0, idx(REF) - idx(m)) if isinstance(m, str) else None)
c['Meses com compra (12m)'] = pos[u12].sum(axis=1)
c['Fat. últimos 3 meses'] = piv[ult3].sum(axis=1).round(2)
c['Fat. 3 meses anteriores'] = piv[ant3].sum(axis=1).round(2)
c['Variação %'] = np.where(c['Fat. 3 meses anteriores'] > 0,
                           (c['Fat. últimos 3 meses'] / c['Fat. 3 meses anteriores'] - 1).round(4), np.nan)
c['Fat. últimos 12 meses'] = piv[u12].sum(axis=1).round(2)
c['Média mensal (12m)'] = (c['Fat. últimos 12 meses'] / 12).round(2)
c['Média mensal (últ. 6m)'] = (piv[ult6].sum(axis=1) / 6).round(2)
c['Média mensal (6m anteriores)'] = (piv[ant6].sum(axis=1) / 6).round(2)
anos = sorted({m[:4] for m in meses})
for a in anos:
    c[f'Total {a}'] = piv[[m for m in meses if m.startswith(a)]].sum(axis=1).round(2)
c['Total geral'] = piv.sum(axis=1).round(2)


def recuperado(l):
    # voltou a comprar (nos últimos 3 meses fechados ou no mês atual) depois de 6+ meses sem compra
    for a, d in zip(l[::-1][1:], l[::-1]):
        if idx(d) - idx(a) >= 7:
            return idx(d) >= idx(ult3[0])
    return False


def status(cod):
    r = c.loc[cod]
    if 'DCCO' in str(r['Parceiro']) and 'SOLUCOES EM ENERGIA' in str(r['Parceiro']):
        return 'Interno DCCO'
    l = compras[cod]
    if not l:
        return 'Inativo'
    if l[0] in ult3 or l[0] == MES_ATUAL:
        return 'Novo'
    ms = r['Meses sem comprar']
    if ms > 12:
        return 'Inativo'
    if ms >= 3:
        # meses com compra nos 12 meses que terminam na última compra
        n12 = sum(1 for m in l if idx(l[-1]) - idx(m) < 12)
        return 'Parou de comprar' if n12 >= 2 else 'Eventual'
    if recuperado(l):
        return 'Recuperado'
    a3, p3 = r['Fat. últimos 3 meses'], r['Fat. 3 meses anteriores']
    if a3 >= 1.3 * p3:
        return 'Em alta'
    if 0 < a3 <= 0.7 * p3:
        return 'Em queda'
    return 'Estável'


c['Status'] = [status(k) for k in c.index]

# ---------- unidade e consultor (faturamento de serviços) ----------
f = pd.read_excel(FAT)
f = f[f['Cód. Parc.'].notna()]
v = 'Valor total sem ST'
uni = f.groupby(['Cód. Parc.', 'Empresa Negociação'])[v].sum().reset_index().sort_values(v).groupby('Cód. Parc.').last()['Empresa Negociação']
cons = f[f['Apelido'].notna() & (f['Apelido'] != '<SEM VENDEDOR>')]
cons = cons.groupby(['Cód. Parc.', 'Apelido'])[v].sum().reset_index().sort_values(v).groupby('Cód. Parc.').last()['Apelido']
c['Unidade'] = c.index.map(uni)
c['Consultor'] = c.index.map(cons)
c['Origem da unidade'] = np.where(c['Unidade'].notna(), 'Faturamento', None)
conhec = c[c['Unidade'].notna()]
por_cidade = conhec.groupby(['Cidade', 'UF'])['Unidade'].agg(lambda s: s.value_counts().idxmax())
por_uf = conhec.groupby('UF')['Unidade'].agg(lambda s: s.value_counts().idxmax())
for k in c.index[c['Unidade'].isna()]:
    chave = (c.at[k, 'Cidade'], c.at[k, 'UF'])
    if chave in por_cidade.index:
        c.at[k, 'Unidade'], c.at[k, 'Origem da unidade'] = por_cidade[chave], 'Estimada pela cidade'
    elif c.at[k, 'UF'] in por_uf.index:
        c.at[k, 'Unidade'], c.at[k, 'Origem da unidade'] = por_uf[c.at[k, 'UF']], 'Estimada pelo estado'

c['Ranking (12m)'] = c['Fat. últimos 12 meses'].rank(ascending=False, method='first').astype(int)
c = c.sort_values('Ranking (12m)').reset_index()
COLS = ['Cód. Parc.', 'Parceiro', 'CPF/CNPJ', 'Tipo', 'Cidade', 'UF', 'Atividade', 'Unidade', 'Consultor', 'Status',
        'Primeira compra', 'Última compra', 'Meses sem comprar', 'Meses com compra (12m)', 'Fat. últimos 3 meses',
        'Fat. 3 meses anteriores', 'Variação %', 'Fat. últimos 12 meses', 'Média mensal (12m)',
        'Média mensal (últ. 6m)', 'Média mensal (6m anteriores)'] + [f'Total {a}' for a in anos] + \
       ['Total geral', 'Ranking (12m)', 'Origem da unidade']
clientes = c[COLS]

# ---------- Top 30 por Unidade ----------
t = clientes[~clientes['Status'].isin(['Interno DCCO', 'Inativo']) & (clientes['Média mensal (últ. 6m)'] > 0)].copy()
t['Variação % (6m)'] = np.where(t['Média mensal (6m anteriores)'] > 0,
                                (t['Média mensal (últ. 6m)'] / t['Média mensal (6m anteriores)'] - 1).round(4), np.nan)
t['Fat. últimos 6 meses'] = (t['Média mensal (últ. 6m)'] * 6).round(2)
t = t.sort_values(['Unidade', 'Média mensal (últ. 6m)'], ascending=[True, False]).groupby('Unidade').head(30)
t['Posição'] = t.groupby('Unidade').cumcount() + 1
top = t[['Unidade', 'Posição', 'Cód. Parc.', 'Parceiro', 'Cidade', 'UF', 'Atividade', 'Consultor', 'Status',
         'Média mensal (últ. 6m)', 'Média mensal (6m anteriores)', 'Variação % (6m)', 'Fat. últimos 6 meses',
         'Última compra', 'Origem da unidade']]

# ---------- Deixaram de Comprar ----------
d = clientes[(clientes['Meses sem comprar'] >= 3) & (clientes['Total geral'] >= 100000)
             & (clientes['Status'] != 'Interno DCCO')].copy()
d['Melhor ano'] = d[[f'Total {a}' for a in anos]].max(axis=1)
d = d.sort_values('Total geral', ascending=False)
deixaram = d[['Cód. Parc.', 'Parceiro', 'CPF/CNPJ', 'Cidade', 'UF', 'Atividade', 'Unidade', 'Consultor', 'Status',
              'Primeira compra', 'Última compra', 'Meses sem comprar'] + [f'Total {a}' for a in anos] +
             ['Total geral', 'Melhor ano', 'Origem da unidade']]

# ---------- Evolução Mensal ----------
e = piv.copy().round(2)
e.insert(0, 'Total', piv.sum(axis=1).round(2))
e = e.join(clientes.set_index('Cód. Parc.')[['Parceiro', 'UF', 'Status']]).reset_index()
e = e.sort_values('Total', ascending=False)
e.insert(0, 'Posição', range(1, len(e) + 1))
evol = e[['Posição', 'Cód. Parc.', 'Parceiro', 'UF', 'Status', 'Total'] + meses]

# ---------- Resumo por Mês ----------
fat_mes = piv.sum(axis=0)
cli_mes = pos.sum(axis=0)
novos = pd.Series([m for l in compras if l for m in l[:1]]).value_counts()
res = pd.DataFrame({'Mês': meses})
res['Situação'] = np.where(res['Mês'] < MES_ATUAL, 'Fechado', 'Parcial')
res['Clientes'] = res['Mês'].map(cli_mes).astype(int)
res['Faturamento'] = res['Mês'].map(fat_mes).round(2)
res['Ticket médio'] = (res['Faturamento'] / res['Clientes'].replace(0, np.nan)).round(2)
res['Clientes novos'] = res['Mês'].map(novos).fillna(0).astype(int)
fm = res.set_index('Mês')['Faturamento']
res['Var. % mês anterior'] = [round(fm[m] / fm[meses[i - 1]] - 1, 4) if i and m < MES_ATUAL and fm[meses[i - 1]] else None
                              for i, m in enumerate(meses)]
res['Var. % mesmo mês ano anterior'] = [round(fm[m] / fm[f'{int(m[:4]) - 1}{m[4:]}'] - 1, 4)
                                        if m < MES_ATUAL and f'{int(m[:4]) - 1}{m[4:]}' in fm.index else None
                                        for m in meses]

# ---------- Legenda ----------
regras = [('Novo', 'Primeira compra nos últimos 3 meses fechados ou no mês atual.'),
          ('Em alta', 'Ativo; faturamento dos últimos 3 meses pelo menos 30% acima dos 3 anteriores.'),
          ('Estável', 'Ativo; variação entre -30% e +30% contra os 3 meses anteriores.'),
          ('Em queda', 'Ativo; faturamento dos últimos 3 meses pelo menos 30% abaixo dos 3 anteriores.'),
          ('Recuperado', 'Voltou a comprar depois de 6 meses ou mais parado.'),
          ('Parou de comprar', 'Comprava (2 ou mais meses com compra em 12) e está há 3 a 12 meses sem comprar.'),
          ('Eventual', 'Comprou em um mês só e está há 3 a 12 meses sem comprar.'),
          ('Inativo', 'Sem compra há mais de 12 meses.'),
          ('Interno DCCO', 'Empresa do próprio grupo DCCO (fora das análises de carteira).')]
leg = [['CLIENTES - Base Mensal Sankhya', None, None, None],
       ['Atualizado em', AGORA.strftime('%d/%m/%Y %H:%M'), None, None],
       ['Mês de referência (último fechado)', REF, None, None],
       ['Últimos 3 meses', f'{ult3[0]} a {ult3[-1]}', None, None],
       ['3 meses anteriores', f'{ant3[0]} a {ant3[-1]}', None, None],
       ['Últimos 12 meses', f'{u12[0]} a {u12[-1]}', None, None],
       ['Compra', 'mês com faturamento maior que zero (devolução não conta)', None, None],
       ['Unidade e consultor', 'onde o cliente mais faturou no relatório de faturamento de serviços; sem faturamento lá, '
                               'unidade estimada pela cidade ou estado (coluna Origem da unidade)', None, None],
       ['Top 30 por Unidade', f'30 maiores de cada unidade pela média mensal de {ult6[0]} a {ult6[-1]}, '
                              f'comparada com {ant6[0]} a {ant6[-1]}', None, None],
       ['Deixaram de Comprar', 'sem compra há 3 meses ou mais e total histórico de R$ 100.000 ou mais', None, None],
       [None, None, None, None],
       ['Status', 'Regra', 'Clientes', 'Fat. últimos 12 meses']]
for s, r in regras:
    sel = clientes['Status'] == s
    leg.append([s, r, int(sel.sum()), round(float(clientes.loc[sel, 'Fat. últimos 12 meses'].sum()), 2)])
leg.append(['Total', None, len(clientes), round(float(clientes['Fat. últimos 12 meses'].sum()), 2)])

with pd.ExcelWriter(SAIDA, engine='openpyxl') as w:
    clientes.to_excel(w, sheet_name='Clientes', index=False)
    top.to_excel(w, sheet_name='Top 30 por Unidade', index=False)
    deixaram.to_excel(w, sheet_name='Deixaram de Comprar', index=False)
    evol.to_excel(w, sheet_name='Evolução Mensal', index=False)
    res.to_excel(w, sheet_name='Resumo por Mês', index=False)
    b.to_excel(w, sheet_name='Base', index=False)
    pd.DataFrame(leg).to_excel(w, sheet_name='Legenda', index=False, header=False)
    for ws in w.book.worksheets:
        ws.freeze_panes = 'A2' if ws.title != 'Legenda' else None
print(f'{SAIDA}: {len(clientes)} clientes; ref {REF}')
print(clientes['Status'].value_counts().to_string())
print(f'Top30={len(top)} Deixaram={len(deixaram)}')
