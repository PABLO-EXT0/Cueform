#!/usr/bin/env python3
"""Compare compiled PE RT_ICON pixels with the approved ICO. Requires Pillow."""
import argparse
import io
from pathlib import Path
import struct
from PIL import Image, ImageChops

def pe_icons(path):
    b=Path(path).read_bytes();pe=struct.unpack_from('<I',b,60)[0]
    count=struct.unpack_from('<H',b,pe+6)[0];optional_size=struct.unpack_from('<H',b,pe+20)[0];opt=pe+24
    data=opt+(112 if struct.unpack_from('<H',b,opt)[0]==0x20b else 96)
    resource_rva=struct.unpack_from('<I',b,data+16)[0]
    sections=[struct.unpack_from('<IIII',b,opt+optional_size+40*i+8) for i in range(count)]
    def offset(rva):
        for virtual_size,virtual_address,size,raw in sections:
            if virtual_address<=rva<virtual_address+max(virtual_size,size):return raw+rva-virtual_address
        raise ValueError('resource outside PE sections')
    base=offset(resource_rva)
    def entries(relative):
        names,ids=struct.unpack_from('<HH',b,base+relative+12)
        return [struct.unpack_from('<II',b,base+relative+16+8*i) for i in range(names+ids)]
    blobs=[]
    def visit(relative):
        for ident,value in entries(relative):
            if value&0x80000000:visit(value&0x7fffffff)
            else:
                rva,size=struct.unpack_from('<II',b,base+value);start=offset(rva);blobs.append(b[start:start+size])
    for ident,value in entries(0):
        if ident==3:visit(value&0x7fffffff)
    return blobs

def verify(pe,reference):
    canonical=Image.open(reference);blobs=pe_icons(pe)
    if not blobs:raise ValueError('PE has no icon resources')
    for blob in blobs:
        png=blob.startswith(b'\x89PNG')
        if png:w,h=Image.open(io.BytesIO(blob)).size;bits=32
        else:w,h=struct.unpack_from('<ii',blob,4);h//=2;bits=struct.unpack_from('<H',blob,14)[0]
        ico=struct.pack('<HHHBBBBHHII',0,1,1,w%256,h%256,0,0,1,bits,len(blob),22)+blob
        actual=Image.open(io.BytesIO(ico)).convert('RGBA')
        if (w,h) not in canonical.ico.sizes():raise ValueError('unapproved icon dimensions')
        expected=canonical.ico.getimage((w,h)).convert('RGBA')
        if any(ImageChops.difference(actual,expected).getextrema()[i][1] for i in range(4)):
            raise ValueError(f'{Path(pe).name}: {w}x{h} icon differs from approved Cueform artwork')
    print(f'{Path(pe).name}: all {len(blobs)} embedded icons match approved Cueform pixels')

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--reference',required=True);p.add_argument('--pe',action='append',required=True)
    a=p.parse_args()
    for pe in a.pe:verify(pe,a.reference)
