// Build native icon resources from the Friel feather silhouette.
import AppKit
func render(_ size:Int,_ mac:Bool)->Data{
 let n=CGFloat(size)
 let ctx=CGContext(data:nil,width:size,height:size,bitsPerComponent:8,bytesPerRow:0,space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue)!
 ctx.scaleBy(x:n/1024,y:n/1024)
 let margin:CGFloat=mac ? 100:36
 let box=CGRect(x:margin,y:margin,width:1024-2*margin,height:1024-2*margin)
 ctx.addPath(CGPath(roundedRect:box,cornerWidth:184,cornerHeight:184,transform:nil))
 ctx.setFillColor(red:0.024,green:0.225,blue:0.171,alpha:1);ctx.fillPath()
 // Feather outline in the wordmark's 72 by 90 coordinate system.
 let h:CGFloat=mac ? 620:740
 ctx.saveGState()
 ctx.translateBy(x:500-h*0.4,y:512+h/2)
 ctx.scaleBy(x:h/90,y:-h/90)
 let feather=CGMutablePath()
 func point(_ x:Double,_ y:Double)->CGPoint { CGPoint(x:x,y:y) }
 func curve(_ a:Double,_ b:Double,_ c:Double,_ d:Double,_ e:Double,_ f:Double) {
     feather.addCurve(to:point(e,f),control1:point(a,b),control2:point(c,d))
 }
 feather.move(to:point(5,86))
 curve(9,77,10,70,10,59)
 curve(7,35,18,21,41,15)
 curve(53,12,61,10,67,4)
 curve(63,21,54,27,40,30)
 curve(28,32,22,37,18,45)
 curve(19,39,22,34,26,29)
 curve(17,38,14,51,14,63)
 curve(19,33,37,37,55,32)
 curve(48,53,26,40,16,59)
 curve(22,50,34,52,42,50)
 curve(37,62,24,55,17,66)
 curve(12,72,11,80,5,86)
 feather.closeSubpath()
 ctx.addPath(feather);ctx.setFillColor(CGColor(gray:1,alpha:1));ctx.fillPath()
 ctx.restoreGState()
 return NSBitmapImageRep(cgImage:ctx.makeImage()!).representation(using:.png,properties:[:])!
}
let dir=URL(fileURLWithPath:CommandLine.arguments[1])
for s in [16,32,128,256,512] {
 for k in [1,2] {try render(s*k,true).write(to:dir.appendingPathComponent("icon_\(s)x\(s)"+(k==2 ? "@2x":"")+".png"))}
}
let sizes=[16,24,32,48,64,128,256]
var ico=Data([0,0,1,0,UInt8(sizes.count),0]),payload=Data()
func add(_ n:Int){var v=UInt32(n).littleEndian;withUnsafeBytes(of:&v){ico.append(contentsOf:$0)}}
for size in sizes {
 let png=render(size,false),s=UInt8(size%256)
 ico.append(contentsOf:[s,s,0,0,1,0,32,0]);add(png.count);add(6+16*sizes.count+payload.count);payload.append(png)
}
try (ico+payload).write(to:URL(fileURLWithPath:"assets/Friel.ico"))
