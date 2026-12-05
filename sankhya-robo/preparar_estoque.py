"""Confere e renomeia as planilhas de Posição de Estoque baixadas pelo robô.

Uso: python3 preparar_estoque.py <pasta_downloads> <pasta_envio>

Para cada posicao-estoque-empresa-XX.xlsx: confere que a coluna Empresa tem uma
única empresa e que nenhuma empresa aparece em dois arquivos (sinal de exportação
atrasada). Copia como "Estoque - XX - NOME.xlsx" para a pasta de envio e imprime
uma linha por arquivo: codigo|linhas|nome|sha256|caminho. Sai com erro se algo
não bater, para nada ser enviado ao Drive.
"""
import glob
import hashlib
import os
import re
import shutil
import sys

import warnings

import pandas as pd

warnings.filterwarnings("ignore")

origem, destino = sys.argv[1], sys.argv[2]
os.makedirs(destino, exist_ok=True)
vistos, linhas, erros = {}, [], []
for f in sorted(glob.glob(os.path.join(origem, 'posicao-estoque-empresa-*.xlsx'))):
    cod = re.search(r'empresa-(\d+)', f).group(1)
    df = pd.read_excel(f, header=2)
    emps = df['Empresa'].dropna().unique()
    if len(emps) != 1:
        erros.append(f'{cod}: {len(emps)} empresas no arquivo')
        continue
    nome = str(emps[0]).strip()
    if nome in vistos:
        erros.append(f'{cod}: mesma empresa do arquivo {vistos[nome]} ({nome}) — exportação atrasada')
        continue
    vistos[nome] = cod
    final = os.path.join(destino, f'Estoque - {cod} - {nome}.xlsx'.replace('/', '-'))
    shutil.copy(f, final)
    h = hashlib.sha256(open(final, 'rb').read()).hexdigest()
    linhas.append(f'{cod}|{len(df)}|{nome}|{h}|{os.path.abspath(final)}')

print('\n'.join(linhas))
if erros:
    print('ERROS:\n' + '\n'.join(erros), file=sys.stderr)
    sys.exit(1)
