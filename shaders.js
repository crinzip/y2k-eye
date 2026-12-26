// All positions are in a 1280x720 "art" space, y down. uView = canvas px offset (xy) and px per art unit (z).
// hash() is from "Hash without Sine" by David Hoskins, MIT license: licenses/hash-function.txt
const NOISE = `
float hash(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y); }
`;

export const quadVS = `#version 300 es
void main(){ vec2 p=vec2((gl_VertexID<<1)&2, gl_VertexID&2); gl_Position=vec4(p*2.-1.,0.,1.); }`;

export const sceneFS = `#version 300 es
precision highp float;
${NOISE}
uniform vec2 uRes;
uniform vec4 uView, uHead;  // uHead = shift x, shift y, angle, scale
uniform sampler2D uOpen, uHalf, uClosed, uBall, uIris, uGlint, uLash, uGeo;
uniform vec2 uGaze;        // yaw, pitch in radians (right, down)
uniform float uLid;        // 0 open, .36 half plate, 1 shut; slightly negative when looking up
uniform float uLidSpeed;   // art px the lid edge travels during the exposure
uniform float uLower;      // lower lid offset
uniform float uPupil;      // pupil radius relative to the iris
uniform vec2 uWobble;      // the iris hangs loose behind the cornea and swings after a fast move
uniform float uTime;
out vec4 o;
const vec3 C = vec3(491.5, 325., 136.);
const float BALL = 277., HALF = .36, IR = 136./277.;
#define sm smoothstep
float vnoise3(vec3 p){ vec3 i=floor(p); float f=fract(p.z); f=f*f*(3.-2.*f); return mix(vnoise(p.xy+i.z*37.17), vnoise(p.xy+(i.z+1.)*37.17), f); }
float fbm(vec2 p){ return vnoise(p)*.55+vnoise(p*2.1+7.)*.28+vnoise(p*4.3+19.)*.17; }
vec2 headInv(vec2 p){                                         // the head sways from below, like a neck
  const vec2 PIVOT = vec2(560., 820.); float c=cos(uHead.z), s=sin(uHead.z);
  return PIVOT + mat2(c,-s,s,c)*(p-PIVOT-uHead.xy)/uHead.w;
}
vec4 geo(float x, float row){ return texture(uGeo, vec2((clamp(x,150.,900.)-150.)/750.*(511./512.)+.5/512., (row+.5)/4.)); }
// Move a plate's crease and lash line (ki, li) to where they are right now (k, l).
float warp(float y, float k, float l, float ki, float li){
  const float F = 20.;
  if (y < F) return y;
  if (y < k) return F + (y-F)*(ki-F)/(k-F);
  if (y < l) return ki + (y-k)*(li-ki)/max(l-k, 1.);
  return li + (y-l);
}
vec2 dx, dy;
vec3 plate(sampler2D t, vec2 p){ return textureGrad(t, p/vec2(1280.,720.), dx, dy).rgb; }

void main(){
  vec2 s = vec2(gl_FragCoord.x, uRes.y-gl_FragCoord.y);
  vec2 p = headInv((s-uView.xy)/uView.z);
  dx = dFdx(p)/vec2(1280.,720.); dy = dFdy(p)/vec2(1280.,720.);

  // Skin is dragged a little by the eyeball turning underneath it.
  vec2 e = (p-vec2(C.x, C.y-20.))/vec2(330., 190.);
  float P = uLid, blink = clamp(P, 0., 1.);
  vec2 q = p - vec2(uGaze.x*13. - blink*4., uGaze.y*7.)*exp(-dot(e,e)*1.6);

  vec4 go=geo(q.x,0.), gh=geo(q.x,1.), gc=geo(q.x,2.); float b0=geo(q.x,3.).x;
  vec2 g = P < HALF ? mix(go.xy, gh.xy, P/HALF) : mix(gh.xy, gc.xy, (P-HALF)/(1.-HALF));
  float K=g.x, L=g.y, B=b0+uLower-9.*blink;
  float w = sm(105.,175.,q.x)*(1.-sm(850.,990.,q.x));
  float y = q.y;

  // Upper lid: three plates with their features aligned, then blended.
  #define SRC(G) vec2(q.x, y + w*(warp(min(y,L-1.5),K,L,G.x,G.y) + max(y-L+1.5,0.) - y))
  vec3 up = plate(uOpen, SRC(go));
  float wo=1.-sm(0.,HALF,P), wc=sm(HALF,.95,P), wh=1.-wo-wc, rm=w*sm(K-85.,K+4.,y);
  if (P > .001) up = mix(up, up*wo + plate(uHalf,SRC(gh))*wh + plate(uClosed,SRC(gc))*wc, rm);

  // Lower lid.
  vec3 col = plate(uOpen, vec2(q.x, y-(B-b0)*exp(-max(y-B,0.)/70.)*w));

  // Eyeball: a sphere, so the iris foreshortens as it turns.
  vec3 ball = plate(uBall, p);
  float below = y-L, inside = sm(152.,205.,q.x)*(1.-sm(800.,858.,q.x));
  ball *= mix(vec3(1.), mix(vec3(.44,.66,.71), vec3(1.), sm(-6.,62.,below)), clamp(P*4.,0.,1.)*inside);
  vec2 d = (p-C.xy)/BALL; float z = sqrt(max(1.-dot(d,d), 0.)); vec3 n = vec3(d, z);
  vec3 f = vec3(sin(uGaze.x)*cos(uGaze.y), sin(uGaze.y), cos(uGaze.x)*cos(uGaze.y));
  vec3 rt = normalize(vec3(f.z,0.,-f.x)), dn = cross(f, rt);
  vec2 uv = vec2(dot(n,rt), dot(n,dn))/IR; float r = length(uv);
  float a = (1.-sm(.92,1.05,r))*step(0., dot(n,f));
  // Inside the limbus nothing is rigid: the iris sits in a bowl under the cornea, swings, and its fibres stretch with the pupil.
  const float R0 = .315;
  float bowl = max(1.-r*r, 0.);
  vec2 iv = uv + vec2(rt.z, dn.z)*-.16*bowl - uWobble*(1.-sm(.15,1.,r));
  float ir = length(iv); vec2 dir = iv/max(ir,1e-4);
  float th = atan(dir.y, dir.x);
  float pr = uPupil*(1.+.020*sin(2.*th+uTime*.55)+.014*sin(3.*th-uTime*.8)+.010*sin(5.*th+uTime*1.1));
  float k = clamp((ir-pr)/(1.-pr), 0., 1.2);
  float rr = ir < pr ? ir/pr*R0 : R0+(1.-R0)*pow(k, 1.+(uPupil-R0)*2.2);
  float tw = ((vnoise(dir*2.3+vec2(uTime*.31,-uTime*.23)+9.)-.5)*.17 + (uPupil-R0)*.55*sin(th*3.+1.))*4.*k*max(1.-k,0.);
  dir = mat2(cos(tw),sin(tw),-sin(tw),cos(tw))*dir;
  // A slow, endless burst: the fibres stream out of the pupil, spreading faster the further they get.
  vec2 gx = dFdx(uv)/2.2, gy = dFdy(uv)/2.2;
  vec3 still = textureGrad(uIris, dir*rr/2.2+.5, gx, gy).rgb, flow = vec3(0.);
  for (int i=0;i<2;i++){
    float ph = fract(uTime*.13+float(i)*.5), src = R0+max(rr-R0,0.)*exp((.5-ph)*.46);
    flow += textureGrad(uIris, dir*min(src,.93)/2.2+.5, gx, gy).rgb*(1.-abs(2.*ph-1.));
  }
  float ring = sm(.02,.14,k)*(1.-sm(.66,.94,k));
  vec3 iris = mix(still, flow, ring);
  float out_ = log(max(ir,.08))*2.7-uTime*.16;
  float rays = vnoise3(vec3(dir*8.5, out_))*.6+vnoise3(vec3(dir*19.+5., out_*1.7))*.4;
  float spark = vnoise3(vec3(dir*30., out_*7.)); spark = sm(.84,.97,spark);
  float reach = sm(0.,.10,k)*(1.-sm(.35,.92,k));
  iris += (sm(.50,.85,rays)*vec3(.050,.055,.053) - sm(.52,.22,rays)*vec3(.075,.045,.036) + spark*vec3(.045))*reach;
  // Light entering from above pools on the far side of the iris and slides as the eye turns.
  vec2 lit = normalize(vec2(.12,-.60)-uGaze*1.5);
  iris *= 1.-.07*dot(uv,lit)*sm(.30,.70,r)*(1.-sm(.84,1.,r));
  iris *= mix(vec3(.60,.79,.88), vec3(1.), sm(0.,84.,below));        // shade and lash reflection under the lid
  // Sclera: rounder towards the corners, shaded where it meets the lower lid, with faint mottling that turns with it.
  vec3 wet = mix(vec3(.80,.895,.915), vec3(1.), sm(.35,.97,z));
  wet *= mix(vec3(.90,.95,.955), vec3(1.), sm(-4.,30.,B-y));
  vec2 sph = vec2(atan(dot(n,rt),dot(n,f)), asin(clamp(dot(n,dn),-1.,1.)));
  float mott = fbm(sph*5.+3.), vein = 1.-abs(2.*vnoise(vec2(sph.x*3.,sph.y*10.)+mott*1.1)-1.);
  wet *= 1.-vec3(1.,.55,.5)*((mott-.5)*.06 + sm(.72,1.,vein)*.022*sm(1.2,2.2,r));
  ball *= mix(vec3(1.), wet, inside);
  ball *= 1.-vec3(.10,.05,.04)*exp(-pow((r-1.02)/.13,2.));
  vec3 eye = mix(ball, ball*iris, a);
  eye *= mix(vec3(1.), mix(vec3(.50,.66,.72), vec3(1.), sm(-6.,30.,below)), a);   // contact shadow of lid and lashes
  // The reflection sits on the cornea: it travels about half as far as the pupil.
  vec2 gp = (p - vec2(508.,262.) - f.xy*BALL*.5)/160.+.5;
  if (all(greaterThan(gp,vec2(0.))) && all(lessThan(gp,vec2(1.)))) eye = mix(eye, vec3(.99,1.,1.), texture(uGlint, gp).r*(1.-sm(.92,1.12,r)));

  float soft = 6.+uLidSpeed*.5;
  col = mix(col, eye, (1.-sm(B-9.,B+7.,y))*sm(138.,172.,q.x)*(1.-sm(845.,880.,q.x)));

  // Lashes swing down in front of the eye, then the shut plate takes over.
  float len = mix(.25, 1., sm(.35,1.,P));
  float la = texture(uLash, vec2(q.x, gc.y+max(below,0.)/len)/vec2(1280.,720.)).r;
  la = mix(la, 1., sm(90.,125.,below/len));
  col *= mix(vec3(1.), pow(vec3(la), vec3(1.25,.95,.9)), w*sm(.3,.7,P));
  col = mix(col, plate(uClosed, vec2(q.x, gc.y+below)), w*sm(.80,1.,P)*(1.-sm(60.,135.,below)));
  float lidEdge = sm(-soft, soft, below);
  col = mix(up, col, lidEdge);
  // Alpha marks the open eye, so the background lines can pass behind it.
  float open = lidEdge*(1.-sm(B-5.,B+5.,y))*sm(138.,172.,q.x)*(1.-sm(845.,880.,q.x));
  o = vec4(col, 1.-open);
}`;

export const postFS = `#version 300 es
precision highp float;
uniform sampler2D uScene; uniform vec2 uRes; uniform vec4 uView; uniform float uFrame; out vec4 o;
${NOISE}
void main(){
  vec3 c = texture(uScene, gl_FragCoord.xy/uRes).rgb;
  vec2 g = floor(gl_FragCoord.xy/max(uView.z*.55,1.));
  float n = hash(g+uFrame*17.3)+hash(g+91.7+uFrame*29.1)-1.;
  o = vec4(c + n*.012*(1.15-dot(c,vec3(.33))), 1.);
}`;

export const panelVS = `#version 300 es
uniform vec4 uRect; uniform vec4 uView; uniform vec2 uRes; out vec2 vUv, vArt;
const float SOFT = 5.;             // how far the blurred edge reaches past the pane, in art units
void main(){ vArt=uRect.xy-SOFT+vec2(gl_VertexID&1, gl_VertexID>>1)*(uRect.zw+2.*SOFT); vUv=(vArt-uRect.xy)/uRect.zw;
  vec2 s=(vArt*uView.z+uView.xy)/uRes; gl_Position=vec4(s.x*2.-1.,1.-s.y*2.,0.,1.); }`;

export const panelFS = `#version 300 es
precision highp float;
uniform sampler2D uScene; uniform vec2 uRes; uniform vec4 uRect, uView; uniform float uAlpha, uSeed, uTint;
in vec2 vUv, vArt; out vec4 o;
const float SOFT = 5.;
${NOISE}
void main(){
  vec2 s = gl_FragCoord.xy/uRes; vec3 b = vec3(0.);
  float rot = hash(floor(vArt*1.6)+uSeed)*6.283, lod = clamp(log2(uView.z*5.), 0., 4.);
  for (int i=0;i<8;i++){ float a=rot+float(i)*2.4, r=sqrt((float(i)+.5)/8.)*15.*uView.z; b+=textureLod(uScene, s+vec2(cos(a),sin(a))*r/uRes, lod).rgb; }
  b /= 8.;
  float dir = uSeed*6.283; float grad = .5+dot(vUv-.5, vec2(cos(dir),sin(dir)));       // light falls across each pane
  float g = hash(floor(vArt*1.35)+uSeed*113.)-.5;
  vec3 tint = mix(vec3(.985,1.,.995), vec3(.70,.90,.88), uTint);
  float white = smoothstep(.80,.93,dot(b, vec3(.4,.4,.2)));                            // frosted over skin, a faint mint gel over white
  vec3 c = mix(mix(b, tint, .58), b*mix(vec3(.74,.91,.90), vec3(.60,.84,.84), uTint), white) + g*.06;
  vec2 d = min(vUv,1.-vUv)*uRect.zw, m = smoothstep(-SOFT, SOFT, d);                   // the pane itself is slightly out of focus
  float a = uAlpha*(.52+.48*grad)*m.x*m.y;
  o = vec4(c, clamp(a,0.,1.));
}`;

export const lineVS = `#version 300 es
layout(location=0) in vec4 aPos;   // centre xy, normal xy
layout(location=1) in vec2 aAlong; // side, 0..1 along the line
uniform vec4 uView; uniform vec2 uRes; uniform float uTime, uSeed; out vec2 vL;
const float HW = 18.;
void main(){
  float s=aAlong.y; vec2 c=aPos.xy;
  c.y += sin(s*4.2+uTime*.21+uSeed*5.)*2.2*s + sin(s*9.-uTime*.13+uSeed)*.8*s;    // floats very slightly
  vec2 a = c + aPos.zw*aAlong.x*HW;
  vec2 p=(a*uView.z+uView.xy)/uRes; vL=vec2(aAlong.x*HW, s); gl_Position=vec4(p.x*2.-1.,1.-p.y*2.,0.,1.);
}`;

export const lineFS = `#version 300 es
precision highp float;
uniform vec2 uDraw, uRes; uniform float uGain, uSeed, uTime; uniform vec4 uView; uniform sampler2D uScene; in vec2 vL; out vec4 o;   // uDraw = tail, head along the line
${NOISE}
float n1(float x){ float i=floor(x), f=fract(x); f=f*f*(3.-2.*f); return mix(hash(vec2(i,uSeed+2.)), hash(vec2(i+1.,uSeed+2.)), f); }
void main(){
  float s=vL.y, d=abs(vL.x);
  float vis = (1.-smoothstep(uDraw.y-.09,uDraw.y,s))*smoothstep(uDraw.x,uDraw.x+.09,s);
  float taper = smoothstep(0.,.22,s)*(1.-smoothstep(.52,1.,s));
  float tip = exp(-pow((s-uDraw.y+.06)/.045,2.))+exp(-pow((s-uDraw.x-.06)/.045,2.));
  // Shot through the same soft lens as the face: focus wanders along the length and the strand thins and swells.
  float focus = 1.5 + 3.6*n1(s*3.2+uTime*.05) + 2.2*smoothstep(.45,1.,s) + 1.6*(1.-smoothstep(0.,.25,s));
  float body = (.55+.45*n1(s*7.+9.))*pow(1.9/focus, .62);
  float a = (exp(-d*d/(2.*focus*focus*.42))*.80*body + exp(-d*d/70.)*.13)*taper*vis*(uGain+tip*.45);
  a *= .80+.40*(hash(floor(gl_FragCoord.xy/max(uView.z*.8,1.)))-.5);
  vec2 uv = gl_FragCoord.xy/uRes; float behind = texture(uScene, uv).a;
  vec3 bg = textureLod(uScene, uv, 4.).rgb; float l = dot(bg, vec3(.4,.4,.2)), w = smoothstep(.76,.84,l);
  vec3 c = mix(mix(bg, vec3(1.), .92), bg*vec3(.56,.82,.82), w);        // light over the skin, a soft mint shadow over the white
  o = vec4(c, clamp(a,0.,1.)*behind);
}`;

// Dust shed by the moving end of a line. aDot = x, y, size in art px, alpha.
export const dustVS = `#version 300 es
layout(location=0) in vec4 aDot;
uniform vec4 uView; uniform vec2 uRes; uniform sampler2D uScene; out float vA; out vec3 vC;
void main(){
  vec2 s = (aDot.xy*uView.z+uView.xy)/uRes; s.y = 1.-s.y;
  gl_Position = vec4(s*2.-1.,0.,1.); gl_PointSize = max(aDot.z*uView.z*7., 9.);
  float l = dot(textureLod(uScene, s, 3.).rgb, vec3(.4,.4,.2));       // white on the skin, soft aqua where the page is white
  float w = smoothstep(.775,.815,l); vC = mix(vec3(1.), vec3(.47,.76,.77), w); vA = aDot.w*mix(.9,.62,w)*textureLod(uScene, s, 0.).a;
}`;
export const dustFS = `#version 300 es
precision highp float; in float vA; in vec3 vC; out vec4 o;
void main(){ float d=length(gl_PointCoord-.5)*2.; o=vec4(vC, vA*(exp(-d*d*3.4)-.033)*step(d,1.)); }`;

// The @crinzip link, printed onto the picture before the tape pass so it gets the same blur and VHS treatment.
export const wordVS = `#version 300 es
uniform vec4 uRect; uniform vec2 uRes; out vec2 vUv;
void main(){ vUv=vec2(gl_VertexID&1, gl_VertexID>>1); vec2 s=(uRect.xy+vUv*uRect.zw)/uRes; gl_Position=vec4(s.x*2.-1.,1.-s.y*2.,0.,1.); }`;
export const wordFS = `#version 300 es
precision highp float; uniform sampler2D uWord; uniform vec4 uInk; in vec2 vUv; out vec4 o;
void main(){ o = vec4(uInk.rgb, uInk.a*texture(uWord, vUv).a); }`;

// Final pass: a clean tape of the picture. Follows the parts of the NTSC/VHS chain that ntsc-rs models:
// narrow chroma bandwidth and delay, luma smear with ringing, line jitter, tape noise, head switching.
export const tapeFS = `#version 300 es
precision highp float;
uniform sampler2D uPic; uniform vec2 uRes; uniform float uFrame, uTime, uBlur; uniform vec4 uText; out vec4 o;
${NOISE}
float n1(float x){ float i=floor(x), f=fract(x); f=f*f*(3.-2.*f); return mix(hash(vec2(i,3.7)), hash(vec2(i+1.,3.7)), f); }
const float A = .4;                                                     // strength of the tape effect, 0 to 1
const mat3 YIQ = mat3(.299,.596,.211, .587,-.274,-.523, .114,-.322,.312);
const mat3 RGB = mat3(1.,1.,1., .956,-.272,-1.106, .621,-.647,1.703);
void main(){
  vec2 uv = gl_FragCoord.xy/uRes; float u = uRes.y/480./uRes.x;          // one tape sample, 480 lines tall
  float line = floor((1.-uv.y)*480.);
  float wob = (n1(line*.045+uTime*2.3)-.5)*1.1 + (hash(vec2(line,uFrame))-.5)*.35;
  float sw = smoothstep(474.,480.,line); wob += sw*(5.+4.*hash(vec2(line,uFrame+9.)));      // head switching, last few lines
  float x = uv.x + wob*u*A;
  vec3 clean = texture(uPic, vec2(x,uv.y)).rgb;
  float smear=0., ws=0.; vec2 iq=vec2(0.); float wc=0.;
  vec2 fromText = abs(vec2(gl_FragCoord.x, uRes.y-gl_FragCoord.y)-uText.xy-uText.zw*.5)-uText.zw*.5;
  // Sideways blur over the whole picture.
  float bu = uBlur/uRes.x*mix(.55, 1., smoothstep(-2., 14., max(fromText.x, fromText.y)));   // lighter over the text, so it stays readable
  for (int i=-4;i<=4;i++){ float f=float(i)*1.5, w=exp(-f*f/9.); smear += dot(texture(uPic, vec2(x+f*.47*bu,uv.y)).rgb, vec3(.299,.587,.114))*w; ws+=w; }
  for (int i=-3;i<=3;i++){ float f=float(i)*2., w=exp(-f*f/16.); iq += (YIQ*texture(uPic, vec2(x+f*max(1.25*u,.5*bu)-2.2*u*A,uv.y)).rgb).yz*w; wc+=w; }
  smear/=ws; iq/=wc;
  float back = dot(texture(uPic, vec2(x-3.2*u,uv.y)).rgb, vec3(.299,.587,.114));
  float Y = smear + (smear-back)*.16*A;                       // softened, with a faint echo on edges
  vec2 g = vec2(uv.x/u, line);
  Y += (vnoise(vec2(g.x*.42, line*1.7+uFrame*31.))-.5)*.050*A;                // noise is stretched along the line
  iq += (vec2(vnoise(vec2(g.x*.045, line*.35+uFrame*17.)), vnoise(vec2(g.x*.045+40., line*.35-uFrame*23.)))-.5)*.040*A;
  float drop = step(.99955, hash(vec2(line, uFrame*1.7)))*smoothstep(.62,1.,vnoise(vec2(g.x*.05,line+uFrame)));
  Y = mix(Y, 1., drop*.5*A);
  vec3 iq0 = YIQ*clean; vec3 c = RGB*vec3(Y, mix(iq0.yz, iq*1.04, min(A*1.7+.3,1.)));
  c *= 1.-.028*A*(.5+.5*cos(6.28318*(1.-uv.y)*240.));                     // field structure
  o = vec4(c, 1.);
}`;
