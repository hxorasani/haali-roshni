import net from "node:net";

const SDK_VERSION = 5;
const PACKET = { controller_count: 0, controller_data: 1, protocol_version: 40, set_client_name: 50, update_leds: 1050, update_zone_leds: 1051, update_single_led: 1052 };
const MAX_PACKET_SIZE = 8 * 1024 * 1024;

function make_packet(device_id, packet_id, payload = Buffer.alloc(0)) {
	const header = Buffer.alloc(16);
	header.write("ORGB", 0, "ascii");
	header.writeUInt32LE(device_id >>> 0, 4);
	header.writeUInt32LE(packet_id >>> 0, 8);
	header.writeUInt32LE(payload.length, 12);
	return Buffer.concat([header, payload]);
}
function read_frame(buffer) {
	if (buffer.length < 16) return null;
	if (buffer.toString("ascii", 0, 4) !== "ORGB") throw new Error("OpenRGB returned an invalid packet header.");
	const size = buffer.readUInt32LE(12);
	if (size > MAX_PACKET_SIZE) throw new Error("OpenRGB packet exceeded the safety limit.");
	if (buffer.length < 16 + size) return null;
	return { device_id: buffer.readUInt32LE(4), packet_id: buffer.readUInt32LE(8), payload: buffer.subarray(16, 16 + size), remaining: buffer.subarray(16 + size) };
}
class OpenRgbConnection {
	constructor(host, port) { this.host=host; this.port=port; this.socket=null; this.buffer=Buffer.alloc(0); this.pending=[]; this.waiters=[]; this.closed=false; }
	async connect() {
		await new Promise((resolve,reject)=>{
			const socket=net.createConnection({host:this.host,port:this.port}); this.socket=socket;
			let settled=false;
			const timer=setTimeout(()=>{socket.destroy();reject(new Error("OpenRGB connection timed out."));},2500);
			socket.setNoDelay(true);
			socket.setKeepAlive(true,30000);
			socket.once("connect",()=>{settled=true;clearTimeout(timer);resolve();});
			socket.on("error",error=>{
				this.closed=true;
				this.flush_waiters(error);
				if(!settled){settled=true;clearTimeout(timer);reject(error);}
			});
			socket.on("data",chunk=>this.on_data(chunk));
			socket.on("close",()=>{this.closed=true;this.flush_waiters(new Error("OpenRGB connection closed."));});
		});
	}
	on_data(chunk) {
		this.buffer=Buffer.concat([this.buffer,chunk]);
		try {
			while(true) {
				const frame=read_frame(this.buffer); if(!frame) break; this.buffer=frame.remaining;
				const index=this.waiters.findIndex(waiter=>waiter.packet_id===frame.packet_id&&(waiter.device_id===null||waiter.device_id===frame.device_id));
				if(index>=0){const [waiter]=this.waiters.splice(index,1);clearTimeout(waiter.timer);waiter.resolve(frame);} else this.pending.push(frame);
			}
		} catch(error) { this.flush_waiters(error); this.socket?.destroy(); }
	}
	flush_waiters(error) { for(const waiter of this.waiters.splice(0)){clearTimeout(waiter.timer);waiter.reject(error);} }
	async request(device_id,packet_id,payload=Buffer.alloc(0),timeout_ms=2500) {
		if(!this.socket||this.closed) throw new Error("OpenRGB is not connected.");
		const existing=this.pending.findIndex(frame=>frame.packet_id===packet_id&&(device_id===null||frame.device_id===device_id));
		if(existing>=0) return this.pending.splice(existing,1)[0];
		const response=new Promise((resolve,reject)=>{
			const waiter={device_id,packet_id,resolve,reject,timer:null};
			waiter.timer=setTimeout(()=>{this.waiters=this.waiters.filter(item=>item!==waiter);reject(new Error("OpenRGB did not respond in time."));},timeout_ms);
			this.waiters.push(waiter);
		});
		this.socket.write(make_packet(device_id??0,packet_id,payload)); return response;
	}
	send(device_id,packet_id,payload=Buffer.alloc(0)){if(!this.socket||this.closed)throw new Error("OpenRGB is not connected.");this.socket.write(make_packet(device_id,packet_id,payload));}
	destroy(){this.closed=true;this.flush_waiters(new Error("OpenRGB connection was reset."));this.socket?.destroy();}
}
class Cursor {
	constructor(buffer){this.buffer=buffer;this.offset=0;}
	need(size){if(this.offset+size>this.buffer.length)throw new Error("OpenRGB device data was truncated.");}
	u16(){this.need(2);const value=this.buffer.readUInt16LE(this.offset);this.offset+=2;return value;}
	u32(){this.need(4);const value=this.buffer.readUInt32LE(this.offset);this.offset+=4;return value;}
	i32(){this.need(4);const value=this.buffer.readInt32LE(this.offset);this.offset+=4;return value;}
	string(){const size=this.u16();this.need(size);const value=this.buffer.toString("utf8",this.offset,this.offset+size).replace(/\0+$/,"");this.offset+=size;return value;}
	skip(size){this.need(size);this.offset+=size;}
}
function parse_mode(cursor,version) {
	const name=cursor.string(); if(version<6)cursor.i32();
	const flags=cursor.u32(),speed_min=cursor.u32(),speed_max=cursor.u32();
	if(version>=3){cursor.u32();cursor.u32();}
	cursor.u32();cursor.u32();cursor.u32();
	if(version>=3)cursor.u32();
	cursor.u32();
	const color_mode=cursor.u32(),color_count=cursor.u16(),colors=[];
	for(let index=0;index<color_count;index++)colors.push(cursor.u32());
	return {name,flags,speed_min,speed_max,color_mode,colors};
}
function parse_device(device_id,payload,version) {
	const cursor=new Cursor(payload);cursor.u32();
	const type=cursor.i32(),name=cursor.string(),vendor=version>=1?cursor.string():"";
	const description=cursor.string(),device_version=cursor.string(),serial=cursor.string(),location=cursor.string();
	const mode_count=cursor.u16(),active_mode=cursor.i32(),modes=[];
	for(let i=0;i<mode_count;i++)modes.push(parse_mode(cursor,version));
	const zone_count=cursor.u16(),zones=[];
	for(let i=0;i<zone_count;i++){
		const zone_name=cursor.string(),zone_type=cursor.i32(),leds_min=cursor.u32(),leds_max=cursor.u32(),leds_count=cursor.u32();
		const matrix_length=cursor.u16();if(matrix_length)cursor.skip(matrix_length);
		const segments=[];
		if(version>=4){const count=cursor.u16();for(let j=0;j<count;j++){const segment_name=cursor.string(),segment_type=cursor.i32(),start=cursor.u32(),count_leds=cursor.u32();if(version>=6){const matrix_size=cursor.u16();if(matrix_size)cursor.skip(matrix_size);cursor.u32();}segments.push({name:segment_name,type:segment_type,start,count:count_leds});}}
		if(version>=5)cursor.u32();
		let zone_active_mode=null;
		if(version>=6){zone_active_mode=cursor.i32();const count=cursor.u16();for(let j=0;j<count;j++)parse_mode(cursor,version);cursor.string();}
		zones.push({name:zone_name,type:zone_type,leds_min,leds_max,leds_count,segments,active_mode:zone_active_mode});
	}
	const led_count=cursor.u16(),leds=[];
	for(let i=0;i<led_count;i++){leds.push({name:cursor.string(),index:i});if(version<6)cursor.u32();}
	const color_count=cursor.u16(),colors=[];
	for(let i=0;i<color_count;i++)colors.push(cursor.u32());
	if(version>=5){const count=cursor.u16();for(let i=0;i<count;i++)cursor.string();cursor.u32();}
	let display_name=name;
	if(version>=6){display_name=cursor.string();cursor.skip(cursor.u32());}
	return {id:device_id,type,name,display_name,vendor,description,version:device_version,serial,location,active_mode,modes,zones,leds,colors};
}
export function build_led_update_payload(colors, led_ids, packed) {
	if (!Array.isArray(colors) || !Array.isArray(led_ids) || !Buffer.isBuffer(packed) || packed.length !== 4) throw new Error("Invalid LED update data.");
	const updated_colors = colors.map(color => Number(color) >>> 0);
	for (const led_id of led_ids) {
		if (!Number.isInteger(led_id) || led_id < 0 || led_id >= updated_colors.length) throw new Error("The selected LED is no longer available.");
		updated_colors[led_id] = packed.readUInt32LE(0);
	}
	const payload = Buffer.alloc(6 + updated_colors.length * 4);
	payload.writeUInt32LE(payload.length, 0);
	payload.writeUInt16LE(updated_colors.length, 4);
	for (let index = 0; index < updated_colors.length; index++) payload.writeUInt32LE(updated_colors[index], 6 + index * 4);
	return payload;
}
function color_to_buffer(color, intensity = 100) {
	const match=/^#?([0-9a-f]{6})$/i.exec(color);if(!match)throw new Error("Color must be a six-digit hexadecimal value.");
	const value=match[1],buffer=Buffer.alloc(4);
	const scale = Math.max(0, Math.min(100, Number(intensity))) / 100;
	const red = Math.round(parseInt(value.slice(0,2),16) * scale);
	const green = Math.round(parseInt(value.slice(2,4),16) * scale);
	const blue = Math.round(parseInt(value.slice(4,6),16) * scale);
	buffer.writeUInt32LE(red | (green << 8) | (blue << 16));
	return buffer;
}
export class OpenRgb {
	constructor({host="127.0.0.1",port=6742}={}){this.host=host;this.port=port;this.operation_queue=Promise.resolve();this.connection=null;this.protocol_version=null;this.has_connected=false;this.on_reconnect=null;}
	async with_connection(callback){
		const run = async () => {
			let connection=this.connection;
			try{
				if(!connection||connection.closed){
					connection=new OpenRgbConnection(this.host,this.port);
					this.connection=connection;
					await connection.connect();
					const payload=Buffer.alloc(4);payload.writeUInt32LE(SDK_VERSION);
					let version=0;
					try{const response=await connection.request(0,PACKET.protocol_version,payload,450);if(response.payload.length>=4)version=Math.min(SDK_VERSION,response.payload.readUInt32LE(0));}catch{}
					this.protocol_version=version;
					connection.send(0,PACKET.set_client_name,Buffer.from("Haali Roshni\0"));
					if(this.has_connected)this.on_reconnect?.();
					this.has_connected=true;
				}
				return await callback(connection,this.protocol_version ?? 0);
			}catch(error){
				if(connection?.closed||error.code==="ECONNRESET"||error.code==="EPIPE"||/timed out|did not respond in time|invalid packet|connection closed/i.test(error.message)){
					connection?.destroy();
					if(this.connection===connection){this.connection=null;this.protocol_version=null;}
				}
				throw error;
			}
		};
		const operation=this.operation_queue.then(run,run);
		this.operation_queue=operation.catch(()=>{});
		return operation;
	}
	async get_devices(){
		return this.with_connection(async(connection,version)=>{
			const count_frame=await connection.request(0,PACKET.controller_count);
			if(count_frame.payload.length<4)throw new Error("OpenRGB returned an invalid controller count.");
			const count=count_frame.payload.readUInt32LE(0);if(count>128)throw new Error("OpenRGB reported an unreasonable number of devices.");
			const ids=version>=6?Array.from({length:count},(_,i)=>count_frame.payload.readUInt32LE(4+i*4)):Array.from({length:count},(_,i)=>i);
			const devices=[];
			for(const id of ids){const payload=Buffer.alloc(version?4:0);if(version)payload.writeUInt32LE(version);const frame=await connection.request(id,PACKET.controller_data,payload);devices.push(parse_device(id,frame.payload,version));}
			return {connected:true,host:this.host,port:this.port,protocol_version:version,devices};
		});
	}

	async set_zone_color(device_id, zone_id, color, intensity = 100, device_snapshot = null) {
		const packed = color_to_buffer(color,intensity);
		return this.with_connection(async (connection, version) => {
			if (version < 0) throw new Error("OpenRGB protocol negotiation failed.");
			const frame = device_snapshot?.id === device_id && Array.isArray(device_snapshot.zones)
				? null : await connection.request(device_id, PACKET.controller_data, Buffer.from([version, 0, 0, 0]));
			const device = frame ? parse_device(device_id, frame.payload, version) : device_snapshot;
			if (!Number.isInteger(zone_id) || zone_id < 0 || zone_id >= device.zones.length) throw new Error("The selected OpenRGB zone is no longer available.");
			const zone = device.zones[zone_id];
			if (!zone.leds_count) throw new Error("This zone has no addressable LEDs.");
			const payload = Buffer.alloc(10 + zone.leds_count * 4);
			payload.writeUInt32LE(payload.length, 0);
			payload.writeUInt32LE(zone_id, 4);
			payload.writeUInt16LE(zone.leds_count, 8);
			for (let index = 0; index < zone.leds_count; index++) packed.copy(payload, 10 + index * 4);
			connection.send(device_id, PACKET.update_zone_leds, payload);
			return { applied: true, device: device.name, zone: zone.name, led_count: zone.leds_count, color };
		});
	}
	async set_led_colors(device_id, led_ids, color, intensity = 100, device_snapshot = null) {
		const selected_ids = [...new Set((Array.isArray(led_ids) ? led_ids : [led_ids]).map(Number))];
		if (!selected_ids.length || selected_ids.some(id => !Number.isInteger(id) || id < 0)) throw new Error("Select at least one valid LED.");
		const packed = color_to_buffer(color,intensity);
		return this.with_connection(async (connection, version) => {
			const frame = device_snapshot?.id === device_id && Array.isArray(device_snapshot.leds) && Array.isArray(device_snapshot.colors)
				? null : await connection.request(device_id, PACKET.controller_data, Buffer.from([version, 0, 0, 0]));
			const device = frame ? parse_device(device_id, frame.payload, version) : device_snapshot;
			if (selected_ids.some(id => id >= device.leds.length)) throw new Error("The selected LED is no longer available.");
			if (selected_ids.length === 1) {
				const payload = Buffer.alloc(8);
				payload.writeInt32LE(selected_ids[0], 0);
				packed.copy(payload, 4);
				connection.send(device_id, PACKET.update_single_led, payload);
			} else {
				if (device.colors.length !== device.leds.length) throw new Error("OpenRGB returned an incomplete LED colour list; refresh the device and try again.");
				connection.send(device_id, PACKET.update_leds, build_led_update_payload(device.colors, selected_ids, packed));
			}
			return { applied: true, device: device.name, led_ids: selected_ids, led_count: selected_ids.length, color };
		});
	}
	async set_led_color(device_id, led_id, color, intensity = 100) {
		return this.set_led_colors(device_id, [led_id], color, intensity);
	}

	async set_device_color(device_id,color,intensity=100,device_snapshot=null){
		const packed=color_to_buffer(color,intensity);
		return this.with_connection(async(connection,version)=>{
			let device = device_snapshot?.id === device_id && Array.isArray(device_snapshot.leds) ? device_snapshot : null;
			if (!device) {
				const count_frame=await connection.request(0,PACKET.controller_count),count=count_frame.payload.readUInt32LE(0);
				const ids=version>=6?Array.from({length:count},(_,i)=>count_frame.payload.readUInt32LE(4+i*4)):Array.from({length:count},(_,i)=>i);
				if(!ids.includes(device_id))throw new Error("The selected OpenRGB device is no longer available. Refresh the device list.");
				const request=Buffer.alloc(version?4:0);if(version)request.writeUInt32LE(version);
				const frame=await connection.request(device_id,PACKET.controller_data,request);
				device=parse_device(device_id,frame.payload,version);
			}
			if(!device.leds.length)throw new Error("The selected device has no individually addressable LEDs.");
			const payload=Buffer.alloc(6+device.leds.length*4);payload.writeUInt32LE(payload.length,0);payload.writeUInt16LE(device.leds.length,4);
			for(let i=0;i<device.leds.length;i++)packed.copy(payload,6+i*4);
			connection.send(device_id,PACKET.update_leds,payload);
			return {applied:true,device:device.name,led_count:device.leds.length,color};
		});
	}
}
