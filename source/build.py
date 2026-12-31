import pathlib
A=pathlib.Path(__file__).resolve().parent/'app'
t=open(A/'template.html',encoding='utf-8').read()
p=open(A/'parsha.json',encoding='utf-8').read().strip()
assert t.count('__PARSHA__')==1 and '<' not in p
open(A/'index.html','w',encoding='utf-8').write(t.replace('__PARSHA__',p))

_o=(A/'index.html')
_o.write_text(_o.read_text(encoding='utf-8').replace('__SUKKOS__','[["2026-08-14","2026-10-18"],["2027-09-03","2027-11-07"],["2028-08-23","2028-10-27"],["2029-08-12","2029-10-16"],["2030-08-30","2030-11-03"],["2031-08-20","2031-10-24"],["2032-08-08","2032-10-12"],["2033-08-26","2033-10-30"],["2034-08-16","2034-10-20"],["2035-09-05","2035-11-09"],["2036-08-24","2036-10-28"],["2037-08-12","2037-10-16"]]'),encoding='utf-8')
