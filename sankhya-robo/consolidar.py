"""Junta as planilhas mensais baixadas do Sankhya (Maiores Clientes por Período)
numa base única, com uma aba de evolução mensal por cliente.

Uso: python3 consolidar.py [pasta_downloads] [saida.xlsx] [base_existente.xlsx]
Com base_existente: mantém os meses dela e substitui só os meses baixados agora.
"""
import glob
import os
import re
import sys

import pandas as pd

AQUI = os.path.dirname(os.path.abspath(__file__))
PASTA = sys.argv[1] if len(sys.argv) > 1 else os.path.join(AQUI, 'saida', 'downloads')
SAIDA = sys.argv[2] if len(sys.argv) > 2 else os.path.join(AQUI, 'saida', 'CLIENTES - Base Mensal Sankhya.xlsx')
BASE_EXISTENTE = sys.argv[3] if len(sys.argv) > 3 else None


def ler_mes(arq):
    m = re.search(r'(\d{4})-(\d{2})', os.path.basename(arq))
    mes = f'{m.group(1)}-{m.group(2)}'
    bruto = pd.read_excel(arq, header=None, dtype=str)
    # linha de cabeçalho = a que contém "Cód. Parc."
    lin = bruto.index[bruto.iloc[:, 0].astype(str).str.strip() == 'Cód. Parc.'][0]
    df = bruto.iloc[lin + 1:].copy()
    df.columns = [str(c).strip() for c in bruto.iloc[lin]]
    df = df[df['Cód. Parc.'].notna() & df['Parceiro'].notna()]
    df['Valor Acumulado'] = pd.to_numeric(df['Valor Acumulado'], errors='coerce').fillna(0.0)
    df.insert(0, 'Mês', mes)
    return df


def main():
    arquivos = sorted(glob.glob(os.path.join(PASTA, 'maiores-clientes-*.xls*')))
    if not arquivos:
        sys.exit(f'Nenhuma planilha em {PASTA}')
    base = pd.concat([ler_mes(a) for a in arquivos], ignore_index=True)
    if BASE_EXISTENTE:
        antiga = pd.read_excel(BASE_EXISTENTE, sheet_name='Base', dtype={'Mês': str, 'CPF/CNPJ': str})
        antiga = antiga[~antiga['Mês'].isin(base['Mês'].unique())]
        print(f'base existente: {antiga["Mês"].nunique()} meses mantidos; substituídos: {sorted(base["Mês"].unique())}')
        base = pd.concat([antiga, base], ignore_index=True)
    base = base.sort_values(['Mês', 'Valor Acumulado'], ascending=[True, False], kind='stable')
    for c in ('Cód. Parc.', 'Cód. Cidade', 'Cód. Atividade'):
        base[c] = pd.to_numeric(base[c], errors='coerce').astype('Int64')

    evol = base.pivot_table(index=['Cód. Parc.', 'Parceiro'], columns='Mês',
                            values='Valor Acumulado', aggfunc='sum', fill_value=0)
    evol['Total'] = evol.sum(axis=1)
    evol = evol.sort_values('Total', ascending=False).reset_index()

    resumo = base.groupby('Mês').agg(Clientes=('Cód. Parc.', 'nunique'),
                                     Faturamento=('Valor Acumulado', 'sum')).reset_index()

    with pd.ExcelWriter(SAIDA, engine='openpyxl') as w:
        base.to_excel(w, sheet_name='Base', index=False)
        evol.to_excel(w, sheet_name='Evolução Mensal', index=False)
        resumo.to_excel(w, sheet_name='Resumo por Mês', index=False)
    print(f'{SAIDA}: {len(base)} linhas, {base["Mês"].nunique()} meses, {len(evol)} clientes')
    print(resumo.to_string(index=False))


if __name__ == '__main__':
    main()
