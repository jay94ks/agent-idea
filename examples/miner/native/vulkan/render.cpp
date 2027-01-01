#include <vulkan/vulkan.hpp>
#include <fstream>
#include <iostream>
#include <stdexcept>
#include <string>
#include <vector>

using namespace vk;
using namespace std;

struct Board {
    int cols, rows;
    string cells;
    explicit Board(const char* path) {
        ifstream in(path);
        string magic, line;
        if (!(in >> magic >> cols >> rows) || magic != "STAR1" ||
            cols < 1 || rows < 1 || cols > 64 || rows > 64)
            throw runtime_error("invalid STAR1 dimensions/header");
        for (int i=0; i<rows; ++i) {
            if (!(in >> line) || line.size()!=size_t(cols) ||
                line.find_first_not_of("#F*012345678")!=string::npos)
                throw runtime_error("invalid board row");
            cells+=line;
        }
        if (in >> line) throw runtime_error("trailing board data");
    }
};

UniqueShaderModule shader(Device dev, const char* path) {
    ifstream file(path, ios::binary|ios::ate);
    streamoff bytes=file.tellg();
    if (bytes<=0 || bytes%4) throw runtime_error(path);
    vector<uint32_t> words(bytes/4);
    file.seekg(0);
    if (!file.read(reinterpret_cast<char*>(words.data()),bytes)) throw runtime_error(path);
    return dev.createShaderModuleUnique(ShaderModuleCreateInfo({},bytes,words.data()));
}

int main(int argc, char** argv) try {
    if (argc!=3 && argc!=4) throw runtime_error("usage: render input.board output.ppm [pbr|stylized]");
    const char* fragment="tile.frag.spv";
    if (argc==4) {
        const string mode(argv[3]);
        if (mode=="pbr") fragment="tile.pbr.spv";
        else if (mode=="stylized") fragment="tile.stylized.spv";
        else throw runtime_error("unknown material mode");
        cout<<"fragment="<<fragment<<" board="<<argv[1]<<endl;
    }
    Board board(argv[1]);
    constexpr int tile=48;
    const Extent2D size(uint32_t(board.cols*tile),uint32_t(board.rows*tile));
    const auto bytes=size.width*size.height*4;
    auto instance=createInstanceUnique(InstanceCreateInfo{});
    PhysicalDevice gpu;
    uint32_t family=0;
    for (auto candidate: instance->enumeratePhysicalDevices()) {
        auto queues=candidate.getQueueFamilyProperties();
        for (uint32_t i=0; i<queues.size(); ++i) {
            if (queues[i].queueFlags & QueueFlagBits::eGraphics) {
                gpu=candidate;
                family=i;
                break;
            }
        }
        if (gpu) break;
    }
    if (!gpu) throw runtime_error("no Vulkan graphics queue");
    auto props=gpu.getProperties();
    auto type=props.deviceType;
    const char* backend=type==PhysicalDeviceType::eCpu ? "software" :
        (type==PhysicalDeviceType::eDiscreteGpu || type==PhysicalDeviceType::eIntegratedGpu) ?
        "hardware-reported" : "virtual/unknown";
    cout<<"device="<<props.deviceName.data()<<" type="<<to_string(type)<<" backend="<<backend
        <<" driverVersion="<<props.driverVersion<<" API="<<VK_VERSION_MAJOR(props.apiVersion)
        <<'.'<<VK_VERSION_MINOR(props.apiVersion)<<" queue="<<family<<endl;
    float priority=1;
    DeviceQueueCreateInfo queueInfo({},family,1,&priority);
    auto dev=gpu.createDeviceUnique(DeviceCreateInfo({},1,&queueInfo));
    auto queue=dev->getQueue(family,0);
    auto allocate=[&](MemoryRequirements req,MemoryPropertyFlags flags) {
        auto mem=gpu.getMemoryProperties();
        for (uint32_t i=0;i<mem.memoryTypeCount;i++) {
            if ((req.memoryTypeBits&(1u<<i)) && (mem.memoryTypes[i].propertyFlags&flags)==flags)
                return dev->allocateMemoryUnique(MemoryAllocateInfo(req.size,i));
        }
        throw runtime_error("no compatible memory type");
    };
    // Declare allocations before bound resources for reverse-order RAII teardown.
    UniqueDeviceMemory imageMem, hostMem;
    auto format=Format::eR8G8B8A8Unorm;
    Extent3D extent(size.width,size.height,1);
    auto image=dev->createImageUnique(ImageCreateInfo({},ImageType::e2D,format,extent,1,1,
        SampleCountFlagBits::e1,ImageTiling::eOptimal,
        ImageUsageFlagBits::eColorAttachment|ImageUsageFlagBits::eTransferSrc));
    imageMem=allocate(dev->getImageMemoryRequirements(*image),{});
    dev->bindImageMemory(*image,*imageMem,0);
    auto buffer=dev->createBufferUnique(BufferCreateInfo({},bytes,BufferUsageFlagBits::eTransferDst));
    hostMem=allocate(dev->getBufferMemoryRequirements(*buffer),MemoryPropertyFlagBits::eHostVisible);
    dev->bindBufferMemory(*buffer,*hostMem,0);
    auto view=dev->createImageViewUnique(ImageViewCreateInfo({},*image,ImageViewType::e2D,format,{},
        ImageSubresourceRange(ImageAspectFlagBits::eColor,0,1,0,1)));
    AttachmentDescription color({},format,SampleCountFlagBits::e1,AttachmentLoadOp::eClear,
        AttachmentStoreOp::eStore,AttachmentLoadOp::eDontCare,AttachmentStoreOp::eDontCare,
        ImageLayout::eUndefined,ImageLayout::eTransferSrcOptimal);
    AttachmentReference ref(0,ImageLayout::eColorAttachmentOptimal);
    SubpassDescription sub({},PipelineBindPoint::eGraphics,0,nullptr,1,&ref);
    SubpassDependency toCopy(0,VK_SUBPASS_EXTERNAL,PipelineStageFlagBits::eColorAttachmentOutput,
        PipelineStageFlagBits::eTransfer,AccessFlagBits::eColorAttachmentWrite,AccessFlagBits::eTransferRead);
    auto pass=dev->createRenderPassUnique(RenderPassCreateInfo({},1,&color,1,&sub,1,&toCopy));
    auto frame=dev->createFramebufferUnique(FramebufferCreateInfo({},*pass,1,&*view,size.width,size.height,1));

    auto vert=shader(*dev,"tile.vert.spv"), frag=shader(*dev,fragment);
    PipelineShaderStageCreateInfo stages[]={
        {{},ShaderStageFlagBits::eVertex,*vert,"main"},
        {{},ShaderStageFlagBits::eFragment,*frag,"main"}};
    PushConstantRange range(ShaderStageFlagBits::eFragment,0,4);
    auto layout=dev->createPipelineLayoutUnique(PipelineLayoutCreateInfo({},0,nullptr,1,&range));
    PipelineVertexInputStateCreateInfo vertex;
    PipelineInputAssemblyStateCreateInfo assembly({},PrimitiveTopology::eTriangleList);
    Viewport viewport(0,0,float(size.width),float(size.height),0,1);
    PipelineViewportStateCreateInfo vp({},1,&viewport,1,nullptr);
    PipelineRasterizationStateCreateInfo raster;
    raster.lineWidth=1;
    PipelineMultisampleStateCreateInfo samples;
    PipelineColorBlendAttachmentState write;
    write.colorWriteMask=ColorComponentFlags(0xf);
    PipelineColorBlendStateCreateInfo blend({},false,LogicOp::eCopy,1,&write);
    DynamicState scissor=DynamicState::eScissor;
    PipelineDynamicStateCreateInfo dynamic({},1,&scissor);
    GraphicsPipelineCreateInfo info({},2,stages,&vertex,&assembly,nullptr,&vp,&raster,&samples,
        nullptr,&blend,&dynamic,*layout,*pass,0);
    auto pipeline=dev->createGraphicsPipelineUnique({},info).value;
    auto pool=dev->createCommandPoolUnique(CommandPoolCreateInfo({},family));
    auto commands=dev->allocateCommandBuffersUnique(CommandBufferAllocateInfo(*pool,CommandBufferLevel::ePrimary,1));
    auto cmd=*commands.front();
    cmd.begin(CommandBufferBeginInfo{});
    ClearValue clear(ClearColorValue(std::array<float,4>{1,0,1,1}));
    cmd.beginRenderPass(RenderPassBeginInfo(*pass,*frame,Rect2D(Offset2D(0,0),size),1,&clear),SubpassContents::eInline);
    cmd.bindPipeline(PipelineBindPoint::eGraphics,*pipeline);
    for (int i=0;i<board.rows*board.cols;++i) {
        int32_t token=board.cells[i];
        Rect2D rect(Offset2D(i%board.cols*tile,i/board.cols*tile),Extent2D(tile,tile));
        cmd.setScissor(0,1,&rect);
        cmd.pushConstants(*layout,ShaderStageFlagBits::eFragment,0,4,&token);
        cmd.draw(3,1,0,0);
    }
    cmd.endRenderPass();
    BufferImageCopy copy(0,0,0,ImageSubresourceLayers(ImageAspectFlagBits::eColor,0,0,1),Offset3D(0,0,0),extent);
    cmd.copyImageToBuffer(*image,ImageLayout::eTransferSrcOptimal,*buffer,1,&copy);
    MemoryBarrier barrier(AccessFlagBits::eTransferWrite,AccessFlagBits::eHostRead);
    cmd.pipelineBarrier(PipelineStageFlagBits::eTransfer,PipelineStageFlagBits::eHost,{},1,&barrier,0,nullptr,0,nullptr);
    cmd.end();
    SubmitInfo submit(0,nullptr,nullptr,1,&cmd);
    queue.submit(submit,{});
    queue.waitIdle();
    auto pixels=static_cast<const char*>(dev->mapMemory(*hostMem,0,VK_WHOLE_SIZE));
    dev->invalidateMappedMemoryRanges(MappedMemoryRange(*hostMem,0,VK_WHOLE_SIZE));
    ofstream out(argv[2],ios::binary);
    out<<"P6\n"<<size.width<<' '<<size.height<<"\n255\n";
    for (uint32_t i=0;i<bytes;i+=4) out.write(pixels+i,3);
    dev->unmapMemory(*hostMem);
    out.close();
    if (!out) throw runtime_error("PPM write failed");
    cout<<"readback="<<argv[2]<<" extent="<<size.width<<'x'<<size.height<<endl;
    return 0;
} catch (const exception& e) {
    cerr<<e.what()<<'\n';
    return 1;
}
