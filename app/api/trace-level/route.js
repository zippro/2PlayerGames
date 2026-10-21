import { writeFileSync } from 'fs';
import { join } from 'path';
import { NextResponse } from 'next/server';

export async function POST(request) {
  try {
    const formData = await request.formData();
    const file = formData.get('image');
    const filename = formData.get('filename') || 'level-ref.png';
    
    if (!file) {
      return NextResponse.json({ error: 'No image provided' }, { status: 400 });
    }

    const bytes = await file.arrayBuffer();
    const buffer = Buffer.from(bytes);
    
    const savePath = join(process.cwd(), 'public', filename);
    writeFileSync(savePath, buffer);
    
    return NextResponse.json({ 
      success: true, 
      path: savePath,
      size: buffer.length,
      filename 
    });
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
