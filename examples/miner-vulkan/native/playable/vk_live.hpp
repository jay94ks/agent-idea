#pragma once
#include <windows.h>
#include <vulkan/vulkan.h>
#include <algorithm>
#include <array>
#include <cstdint>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <functional>
#include <limits>
#include <stdexcept>
#include <string>
#include <vector>

namespace miner {
namespace fs=std::filesystem;
using Bytes=std::vector<uint8_t>;
inline Bytes read(const fs::path& p){
    std::ifstream f(p,std::ios::binary|std::ios::ate);
    if(!f) throw std::runtime_error("Cannot open asset: "+p.filename().u8string());
    auto n=f.tellg(); if(n<=0 || n>std::streamoff(128*1024*1024)) throw std::runtime_error("Invalid asset size");
    Bytes b(static_cast<size_t>(n)); f.seekg(0);
    if(!f.read(reinterpret_cast<char*>(b.data()),static_cast<std::streamsize>(b.size()))) throw std::runtime_error("Asset read failed");
    return b;
}
inline void vkcheck(VkResult r,const char* name){if(r!=VK_SUCCESS)throw std::runtime_error(std::string(name)+": VkResult "+std::to_string(r));}
#define VM(call) ::miner::vkcheck((call),#call)
struct Vertex {float x,y,z,r,g,b,a,u,v;};
struct Buffer {VkBuffer handle{}; VkDeviceMemory memory{}; void* cpu{}; VkDeviceSize capacity{};};
struct Image {VkImage handle{}; VkDeviceMemory memory{}; VkImageView view{};};
struct SwapImage {VkImageView view{}; VkFramebuffer frame{}; VkSemaphore done{};};

// One frame in flight. The graphics fence protects upload/command resources;
// render-finished semaphores belong to swap images, not the graphics frame.
struct Vulkan {
    std::ofstream& log;
    VkInstance instance{}; VkSurfaceKHR surface{}; VkPhysicalDevice physical{};
    VkDevice device{}; VkQueue graphics{},present{}; uint32_t g{},p{};
    VkCommandPool pool{}; VkCommandBuffer cmd{}; VkFence fence{}; VkSemaphore acquired{};
    VkSwapchainKHR swap{}; VkExtent2D extent{}; VkFormat format{}, depthFormat{};
    enum PassIndex{opaque,overlay,worldEffects,passCount};
    VkRenderPass pass{}; std::array<VkPipeline,passCount> pipes{}; std::vector<SwapImage> frames;
    VkShaderModule vs{},ps{}; VkPipelineLayout layout{}; VkDescriptorSetLayout setLayout{};
    VkDescriptorPool descriptors{}; VkDescriptorSet set{}; VkSampler sampler{};
    Buffer stream{}; Image depth{},atlas{}; bool dirty=true;
    explicit Vulkan(std::ofstream& l):log(l){}
    Vulkan(const Vulkan&)=delete; Vulkan& operator=(const Vulkan&)=delete;
    ~Vulkan(){
        if(device){vkDeviceWaitIdle(device); clearSwap(); drop(stream);
            if(descriptors)vkDestroyDescriptorPool(device,descriptors,nullptr);
            if(sampler)vkDestroySampler(device,sampler,nullptr); drop(atlas);
            if(layout)vkDestroyPipelineLayout(device,layout,nullptr);
            if(setLayout)vkDestroyDescriptorSetLayout(device,setLayout,nullptr);
            if(vs)vkDestroyShaderModule(device,vs,nullptr); if(ps)vkDestroyShaderModule(device,ps,nullptr);
            if(acquired)vkDestroySemaphore(device,acquired,nullptr);
            if(fence)vkDestroyFence(device,fence,nullptr); if(pool)vkDestroyCommandPool(device,pool,nullptr);
            vkDestroyDevice(device,nullptr);
        }
        if(surface)vkDestroySurfaceKHR(instance,surface,nullptr);
        if(instance)vkDestroyInstance(instance,nullptr);
    }
    void drop(Buffer& b){if(b.cpu)vkUnmapMemory(device,b.memory);if(b.handle)vkDestroyBuffer(device,b.handle,nullptr);if(b.memory)vkFreeMemory(device,b.memory,nullptr);b={};}
    void drop(Image& i){if(i.view)vkDestroyImageView(device,i.view,nullptr);if(i.handle)vkDestroyImage(device,i.handle,nullptr);if(i.memory)vkFreeMemory(device,i.memory,nullptr);i={};}
    uint32_t memory(uint32_t bits,VkMemoryPropertyFlags flags){
        VkPhysicalDeviceMemoryProperties m{};vkGetPhysicalDeviceMemoryProperties(physical,&m);
        for(uint32_t i=0;i<m.memoryTypeCount;++i)if((bits&(1u<<i))&&(m.memoryTypes[i].propertyFlags&flags)==flags)return i;
        throw std::runtime_error("Required Vulkan memory type unavailable");
    }
    VkSemaphore semaphore(){VkSemaphoreCreateInfo c{VK_STRUCTURE_TYPE_SEMAPHORE_CREATE_INFO};VkSemaphore h{};VM(vkCreateSemaphore(device,&c,nullptr,&h));return h;}
    void buffer(Buffer& b,VkDeviceSize size,VkBufferUsageFlags usage){
        VkBufferCreateInfo c{VK_STRUCTURE_TYPE_BUFFER_CREATE_INFO};c.size=size;c.usage=usage;c.sharingMode=VK_SHARING_MODE_EXCLUSIVE;
        VM(vkCreateBuffer(device,&c,nullptr,&b.handle));VkMemoryRequirements rq{};vkGetBufferMemoryRequirements(device,b.handle,&rq);
        VkMemoryAllocateInfo a{VK_STRUCTURE_TYPE_MEMORY_ALLOCATE_INFO};a.allocationSize=rq.size;a.memoryTypeIndex=memory(rq.memoryTypeBits,VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT|VK_MEMORY_PROPERTY_HOST_COHERENT_BIT);
        VM(vkAllocateMemory(device,&a,nullptr,&b.memory));VM(vkBindBufferMemory(device,b.handle,b.memory,0));VM(vkMapMemory(device,b.memory,0,size,0,&b.cpu));b.capacity=size;
    }
    VkImageView view(VkImage image,VkFormat f,VkImageAspectFlags aspect){
        VkImageViewCreateInfo c{VK_STRUCTURE_TYPE_IMAGE_VIEW_CREATE_INFO};c.image=image;c.viewType=VK_IMAGE_VIEW_TYPE_2D;c.format=f;c.subresourceRange={aspect,0,1,0,1};
        VkImageView h{};VM(vkCreateImageView(device,&c,nullptr,&h));return h;
    }
    void image(Image& i,uint32_t w,uint32_t h,VkFormat f,VkImageUsageFlags use,VkImageAspectFlags aspect){
        VkImageCreateInfo c{VK_STRUCTURE_TYPE_IMAGE_CREATE_INFO};c.imageType=VK_IMAGE_TYPE_2D;c.extent={w,h,1};c.format=f;c.mipLevels=c.arrayLayers=1;c.samples=VK_SAMPLE_COUNT_1_BIT;c.tiling=VK_IMAGE_TILING_OPTIMAL;c.usage=use;c.sharingMode=VK_SHARING_MODE_EXCLUSIVE;
        VM(vkCreateImage(device,&c,nullptr,&i.handle));VkMemoryRequirements r{};vkGetImageMemoryRequirements(device,i.handle,&r);
        VkMemoryAllocateInfo a{VK_STRUCTURE_TYPE_MEMORY_ALLOCATE_INFO};a.allocationSize=r.size;a.memoryTypeIndex=memory(r.memoryTypeBits,VK_MEMORY_PROPERTY_DEVICE_LOCAL_BIT);
        VM(vkAllocateMemory(device,&a,nullptr,&i.memory));VM(vkBindImageMemory(device,i.handle,i.memory,0));i.view=view(i.handle,f,aspect);
    }
    VkShaderModule shader(const fs::path& path){
        auto b=read(path); if(b.size()%4 || b.size()<20)throw std::runtime_error("Invalid SPIR-V size");
        std::vector<uint32_t> words(b.size()/4);std::memcpy(words.data(),b.data(),b.size());if(words[0]!=0x07230203)throw std::runtime_error("Invalid SPIR-V magic");
        VkShaderModuleCreateInfo c{VK_STRUCTURE_TYPE_SHADER_MODULE_CREATE_INFO};c.codeSize=b.size();c.pCode=words.data();VkShaderModule h{};VM(vkCreateShaderModule(device,&c,nullptr,&h));return h;
    }
    void choose(){
        uint32_t n{};VM(vkEnumeratePhysicalDevices(instance,&n,nullptr));if(!n)throw std::runtime_error("No Vulkan physical devices; install the GPU Vulkan driver");
        std::vector<VkPhysicalDevice> devs(n);VM(vkEnumeratePhysicalDevices(instance,&n,devs.data()));int best=-1;
        for(auto d:devs){
            VkPhysicalDeviceProperties pr{};vkGetPhysicalDeviceProperties(d,&pr);
            log<<"Device: "<<pr.deviceName<<" type="<<pr.deviceType<<" api="<<VK_VERSION_MAJOR(pr.apiVersion)<<'.'<<VK_VERSION_MINOR(pr.apiVersion)<<'.'<<VK_VERSION_PATCH(pr.apiVersion)<<" driver="<<pr.driverVersion<<'\n';
            uint32_t ec{};VM(vkEnumerateDeviceExtensionProperties(d,nullptr,&ec,nullptr));std::vector<VkExtensionProperties> ex(ec);VM(vkEnumerateDeviceExtensionProperties(d,nullptr,&ec,ex.data()));
            if(std::none_of(ex.begin(),ex.end(),[](auto& e){return std::strcmp(e.extensionName,VK_KHR_SWAPCHAIN_EXTENSION_NAME)==0;}))continue;
            uint32_t qc{};vkGetPhysicalDeviceQueueFamilyProperties(d,&qc,nullptr);std::vector<VkQueueFamilyProperties> qs(qc);vkGetPhysicalDeviceQueueFamilyProperties(d,&qc,qs.data());
            int gi=-1,pi=-1;
            for(uint32_t i=0;i<qc;++i){VkBool32 ok{};VM(vkGetPhysicalDeviceSurfaceSupportKHR(d,i,surface,&ok));const bool gfx=(qs[i].queueFlags&VK_QUEUE_GRAPHICS_BIT)!=0;
                log<<"  Queue "<<i<<" count="<<qs[i].queueCount<<" graphics="<<gfx<<" present="<<ok<<'\n';
                if(!qs[i].queueCount)continue;if(gfx&&gi<0)gi=int(i);if(ok&&pi<0)pi=int(i);if(gfx&&ok){gi=pi=int(i);break;}}
            uint32_t fc{},pc{};VM(vkGetPhysicalDeviceSurfaceFormatsKHR(d,surface,&fc,nullptr));VM(vkGetPhysicalDeviceSurfacePresentModesKHR(d,surface,&pc,nullptr));
            VkFormat df=VK_FORMAT_UNDEFINED;for(auto f:{VK_FORMAT_D32_SFLOAT,VK_FORMAT_D16_UNORM}){VkFormatProperties fp{};vkGetPhysicalDeviceFormatProperties(d,f,&fp);if(fp.optimalTilingFeatures&VK_FORMAT_FEATURE_DEPTH_STENCIL_ATTACHMENT_BIT){df=f;break;}}
            int score=pr.deviceType==VK_PHYSICAL_DEVICE_TYPE_DISCRETE_GPU?30:pr.deviceType==VK_PHYSICAL_DEVICE_TYPE_INTEGRATED_GPU?20:pr.deviceType==VK_PHYSICAL_DEVICE_TYPE_CPU?0:10;
            if(gi>=0&&pi>=0&&fc&&pc&&df!=VK_FORMAT_UNDEFINED&&score>best){best=score;physical=d;g=uint32_t(gi);p=uint32_t(pi);depthFormat=df;}
        }
        if(!physical)throw std::runtime_error("No device supports Win32 presentation, graphics, swapchain and depth together");
        VkPhysicalDeviceProperties pr{};vkGetPhysicalDeviceProperties(physical,&pr);
        log<<"Selected: "<<pr.deviceName<<" graphics="<<g<<" present="<<p<<(pr.deviceType==VK_PHYSICAL_DEVICE_TYPE_CPU?" (software Vulkan)":"")<<std::endl;
    }
    void init(HINSTANCE h,HWND w,const fs::path& assets,const Bytes& pixels,uint32_t size,bool validation){
        VkApplicationInfo a{VK_STRUCTURE_TYPE_APPLICATION_INFO};a.pApplicationName="StarlightMiner";a.apiVersion=VK_API_VERSION_1_0;
        const char* ex[]={VK_KHR_SURFACE_EXTENSION_NAME,VK_KHR_WIN32_SURFACE_EXTENSION_NAME};const char* layer="VK_LAYER_KHRONOS_validation";
        VkInstanceCreateInfo c{VK_STRUCTURE_TYPE_INSTANCE_CREATE_INFO};c.pApplicationInfo=&a;c.enabledExtensionCount=2;c.ppEnabledExtensionNames=ex;
        if(validation){c.enabledLayerCount=1;c.ppEnabledLayerNames=&layer;log<<"Validation layer requested (SDK required)"<<std::endl;}
        VM(vkCreateInstance(&c,nullptr,&instance));VkWin32SurfaceCreateInfoKHR sc{VK_STRUCTURE_TYPE_WIN32_SURFACE_CREATE_INFO_KHR};sc.hinstance=h;sc.hwnd=w;VM(vkCreateWin32SurfaceKHR(instance,&sc,nullptr,&surface));choose();
        float priority=1;VkDeviceQueueCreateInfo queues[2]={{VK_STRUCTURE_TYPE_DEVICE_QUEUE_CREATE_INFO},{VK_STRUCTURE_TYPE_DEVICE_QUEUE_CREATE_INFO}};
        for(unsigned i=0;i<2;++i){queues[i].queueFamilyIndex=i?p:g;queues[i].queueCount=1;queues[i].pQueuePriorities=&priority;}
        const char* devExt=VK_KHR_SWAPCHAIN_EXTENSION_NAME;VkDeviceCreateInfo dc{VK_STRUCTURE_TYPE_DEVICE_CREATE_INFO};dc.queueCreateInfoCount=g==p?1u:2u;dc.pQueueCreateInfos=queues;dc.enabledExtensionCount=1;dc.ppEnabledExtensionNames=&devExt;
        VM(vkCreateDevice(physical,&dc,nullptr,&device));vkGetDeviceQueue(device,g,0,&graphics);vkGetDeviceQueue(device,p,0,&present);
        VkCommandPoolCreateInfo cp{VK_STRUCTURE_TYPE_COMMAND_POOL_CREATE_INFO};cp.queueFamilyIndex=g;cp.flags=VK_COMMAND_POOL_CREATE_RESET_COMMAND_BUFFER_BIT;VM(vkCreateCommandPool(device,&cp,nullptr,&pool));
        VkCommandBufferAllocateInfo cb{VK_STRUCTURE_TYPE_COMMAND_BUFFER_ALLOCATE_INFO};cb.commandPool=pool;cb.level=VK_COMMAND_BUFFER_LEVEL_PRIMARY;cb.commandBufferCount=1;VM(vkAllocateCommandBuffers(device,&cb,&cmd));
        VkFenceCreateInfo fc{VK_STRUCTURE_TYPE_FENCE_CREATE_INFO};fc.flags=VK_FENCE_CREATE_SIGNALED_BIT;VM(vkCreateFence(device,&fc,nullptr,&fence));acquired=semaphore();
        vs=shader(assets/L"miner.vert.spv");ps=shader(assets/L"miner.frag.spv");
        upload(pixels,size);
    }
    void begin(){VM(vkResetCommandBuffer(cmd,0));VkCommandBufferBeginInfo b{VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO};b.flags=VK_COMMAND_BUFFER_USAGE_ONE_TIME_SUBMIT_BIT;VM(vkBeginCommandBuffer(cmd,&b));}
    void upload(const Bytes& pixels,uint32_t side){
        image(atlas,side,side,VK_FORMAT_R8G8B8A8_SRGB,VK_IMAGE_USAGE_TRANSFER_DST_BIT|VK_IMAGE_USAGE_SAMPLED_BIT,VK_IMAGE_ASPECT_COLOR_BIT);
        Buffer staging{};try{
            buffer(staging,pixels.size(),VK_BUFFER_USAGE_TRANSFER_SRC_BIT);std::memcpy(staging.cpu,pixels.data(),pixels.size());begin();
            VkImageMemoryBarrier b{VK_STRUCTURE_TYPE_IMAGE_MEMORY_BARRIER};b.oldLayout=VK_IMAGE_LAYOUT_UNDEFINED;b.newLayout=VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL;b.srcQueueFamilyIndex=b.dstQueueFamilyIndex=VK_QUEUE_FAMILY_IGNORED;b.image=atlas.handle;b.subresourceRange={VK_IMAGE_ASPECT_COLOR_BIT,0,1,0,1};b.dstAccessMask=VK_ACCESS_TRANSFER_WRITE_BIT;
            vkCmdPipelineBarrier(cmd,VK_PIPELINE_STAGE_TOP_OF_PIPE_BIT,VK_PIPELINE_STAGE_TRANSFER_BIT,0,0,nullptr,0,nullptr,1,&b);
            VkBufferImageCopy r{};r.imageSubresource={VK_IMAGE_ASPECT_COLOR_BIT,0,0,1};r.imageExtent={side,side,1};vkCmdCopyBufferToImage(cmd,staging.handle,atlas.handle,b.newLayout,1,&r);
            b.oldLayout=b.newLayout;b.newLayout=VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;b.srcAccessMask=VK_ACCESS_TRANSFER_WRITE_BIT;b.dstAccessMask=VK_ACCESS_SHADER_READ_BIT;
            vkCmdPipelineBarrier(cmd,VK_PIPELINE_STAGE_TRANSFER_BIT,VK_PIPELINE_STAGE_FRAGMENT_SHADER_BIT,0,0,nullptr,0,nullptr,1,&b);
            VM(vkEndCommandBuffer(cmd));VkSubmitInfo sub{VK_STRUCTURE_TYPE_SUBMIT_INFO};sub.commandBufferCount=1;sub.pCommandBuffers=&cmd;VM(vkQueueSubmit(graphics,1,&sub,VK_NULL_HANDLE));VM(vkQueueWaitIdle(graphics));
        }catch(...){vkDeviceWaitIdle(device);drop(staging);throw;}drop(staging);
        VkSamplerCreateInfo sm{VK_STRUCTURE_TYPE_SAMPLER_CREATE_INFO};sm.magFilter=sm.minFilter=VK_FILTER_LINEAR;sm.addressModeU=sm.addressModeV=sm.addressModeW=VK_SAMPLER_ADDRESS_MODE_CLAMP_TO_EDGE;VM(vkCreateSampler(device,&sm,nullptr,&sampler));
        VkDescriptorSetLayoutBinding binding{0,VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER,1,VK_SHADER_STAGE_FRAGMENT_BIT,nullptr};VkDescriptorSetLayoutCreateInfo d{VK_STRUCTURE_TYPE_DESCRIPTOR_SET_LAYOUT_CREATE_INFO};d.bindingCount=1;d.pBindings=&binding;VM(vkCreateDescriptorSetLayout(device,&d,nullptr,&setLayout));
        VkPipelineLayoutCreateInfo pl{VK_STRUCTURE_TYPE_PIPELINE_LAYOUT_CREATE_INFO};pl.setLayoutCount=1;pl.pSetLayouts=&setLayout;VM(vkCreatePipelineLayout(device,&pl,nullptr,&layout));
        VkDescriptorPoolSize s{VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER,1};VkDescriptorPoolCreateInfo dp{VK_STRUCTURE_TYPE_DESCRIPTOR_POOL_CREATE_INFO};dp.maxSets=1;dp.poolSizeCount=1;dp.pPoolSizes=&s;VM(vkCreateDescriptorPool(device,&dp,nullptr,&descriptors));
        VkDescriptorSetAllocateInfo da{VK_STRUCTURE_TYPE_DESCRIPTOR_SET_ALLOCATE_INFO};da.descriptorPool=descriptors;da.descriptorSetCount=1;da.pSetLayouts=&setLayout;VM(vkAllocateDescriptorSets(device,&da,&set));
        VkDescriptorImageInfo im{sampler,atlas.view,VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL};VkWriteDescriptorSet wr{VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET};wr.dstSet=set;wr.dstBinding=0;wr.descriptorCount=1;wr.descriptorType=VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER;wr.pImageInfo=&im;vkUpdateDescriptorSets(device,1,&wr,0,nullptr);
    }
    void clearSwap(){
        for(auto& f:frames){if(f.frame)vkDestroyFramebuffer(device,f.frame,nullptr);if(f.view)vkDestroyImageView(device,f.view,nullptr);if(f.done)vkDestroySemaphore(device,f.done,nullptr);}frames.clear();drop(depth);
        for(auto& h:pipes){if(h)vkDestroyPipeline(device,h,nullptr);h={};}if(pass)vkDestroyRenderPass(device,pass,nullptr);pass={};
        if(swap)vkDestroySwapchainKHR(device,swap,nullptr);swap={};
    }
    void pipelines(){
        VkAttachmentDescription a[2]{};a[0].format=format;a[1].format=depthFormat;
        for(auto& x:a){x.samples=VK_SAMPLE_COUNT_1_BIT;x.loadOp=VK_ATTACHMENT_LOAD_OP_CLEAR;x.stencilLoadOp=VK_ATTACHMENT_LOAD_OP_DONT_CARE;x.stencilStoreOp=VK_ATTACHMENT_STORE_OP_DONT_CARE;x.initialLayout=VK_IMAGE_LAYOUT_UNDEFINED;}
        a[0].storeOp=VK_ATTACHMENT_STORE_OP_STORE;a[0].finalLayout=VK_IMAGE_LAYOUT_PRESENT_SRC_KHR;a[1].storeOp=VK_ATTACHMENT_STORE_OP_DONT_CARE;a[1].finalLayout=VK_IMAGE_LAYOUT_DEPTH_STENCIL_ATTACHMENT_OPTIMAL;
        VkAttachmentReference cr{0,VK_IMAGE_LAYOUT_COLOR_ATTACHMENT_OPTIMAL},dr{1,VK_IMAGE_LAYOUT_DEPTH_STENCIL_ATTACHMENT_OPTIMAL};VkSubpassDescription sub{};sub.pipelineBindPoint=VK_PIPELINE_BIND_POINT_GRAPHICS;sub.colorAttachmentCount=1;sub.pColorAttachments=&cr;sub.pDepthStencilAttachment=&dr;
        VkSubpassDependency dep{};dep.srcSubpass=VK_SUBPASS_EXTERNAL;dep.dstSubpass=0;dep.srcStageMask=dep.dstStageMask=VK_PIPELINE_STAGE_COLOR_ATTACHMENT_OUTPUT_BIT|VK_PIPELINE_STAGE_EARLY_FRAGMENT_TESTS_BIT|VK_PIPELINE_STAGE_LATE_FRAGMENT_TESTS_BIT;dep.dstAccessMask=VK_ACCESS_COLOR_ATTACHMENT_WRITE_BIT|VK_ACCESS_DEPTH_STENCIL_ATTACHMENT_WRITE_BIT;
        VkRenderPassCreateInfo rp{VK_STRUCTURE_TYPE_RENDER_PASS_CREATE_INFO};rp.attachmentCount=2;rp.pAttachments=a;rp.subpassCount=1;rp.pSubpasses=&sub;rp.dependencyCount=1;rp.pDependencies=&dep;VM(vkCreateRenderPass(device,&rp,nullptr,&pass));
        VkBool32 encode=format!=VK_FORMAT_B8G8R8A8_SRGB&&format!=VK_FORMAT_R8G8B8A8_SRGB;VkSpecializationMapEntry em{0,0,sizeof(encode)};VkSpecializationInfo spec{1,&em,sizeof(encode),&encode};
        VkPipelineShaderStageCreateInfo sh[2]={{VK_STRUCTURE_TYPE_PIPELINE_SHADER_STAGE_CREATE_INFO},{VK_STRUCTURE_TYPE_PIPELINE_SHADER_STAGE_CREATE_INFO}};sh[0].stage=VK_SHADER_STAGE_VERTEX_BIT;sh[0].module=vs;sh[0].pName="main";sh[1].stage=VK_SHADER_STAGE_FRAGMENT_BIT;sh[1].module=ps;sh[1].pName="main";sh[1].pSpecializationInfo=&spec;
        VkVertexInputBindingDescription bd{0,sizeof(Vertex),VK_VERTEX_INPUT_RATE_VERTEX};VkVertexInputAttributeDescription ad[]={{0,0,VK_FORMAT_R32G32B32_SFLOAT,0},{1,0,VK_FORMAT_R32G32B32A32_SFLOAT,12},{2,0,VK_FORMAT_R32G32_SFLOAT,28}};
        VkPipelineVertexInputStateCreateInfo vi{VK_STRUCTURE_TYPE_PIPELINE_VERTEX_INPUT_STATE_CREATE_INFO};vi.vertexBindingDescriptionCount=1;vi.pVertexBindingDescriptions=&bd;vi.vertexAttributeDescriptionCount=3;vi.pVertexAttributeDescriptions=ad;
        VkPipelineInputAssemblyStateCreateInfo ia{VK_STRUCTURE_TYPE_PIPELINE_INPUT_ASSEMBLY_STATE_CREATE_INFO};ia.topology=VK_PRIMITIVE_TOPOLOGY_TRIANGLE_LIST;
        VkPipelineViewportStateCreateInfo vp{VK_STRUCTURE_TYPE_PIPELINE_VIEWPORT_STATE_CREATE_INFO};vp.viewportCount=vp.scissorCount=1;
        VkPipelineRasterizationStateCreateInfo rs{VK_STRUCTURE_TYPE_PIPELINE_RASTERIZATION_STATE_CREATE_INFO};rs.polygonMode=VK_POLYGON_MODE_FILL;rs.cullMode=VK_CULL_MODE_NONE;rs.frontFace=VK_FRONT_FACE_COUNTER_CLOCKWISE;rs.lineWidth=1;
        VkPipelineMultisampleStateCreateInfo ms{VK_STRUCTURE_TYPE_PIPELINE_MULTISAMPLE_STATE_CREATE_INFO};ms.rasterizationSamples=VK_SAMPLE_COUNT_1_BIT;
        VkDynamicState dyns[]={VK_DYNAMIC_STATE_VIEWPORT,VK_DYNAMIC_STATE_SCISSOR};VkPipelineDynamicStateCreateInfo dy{VK_STRUCTURE_TYPE_PIPELINE_DYNAMIC_STATE_CREATE_INFO};dy.dynamicStateCount=2;dy.pDynamicStates=dyns;
        VkPipelineDepthStencilStateCreateInfo ds{VK_STRUCTURE_TYPE_PIPELINE_DEPTH_STENCIL_STATE_CREATE_INFO};ds.depthCompareOp=VK_COMPARE_OP_LESS_OR_EQUAL;
        VkPipelineColorBlendAttachmentState blend{};blend.colorWriteMask=15;blend.srcColorBlendFactor=VK_BLEND_FACTOR_SRC_ALPHA;blend.dstColorBlendFactor=VK_BLEND_FACTOR_ONE_MINUS_SRC_ALPHA;blend.colorBlendOp=VK_BLEND_OP_ADD;blend.srcAlphaBlendFactor=VK_BLEND_FACTOR_ONE;blend.dstAlphaBlendFactor=VK_BLEND_FACTOR_ONE_MINUS_SRC_ALPHA;blend.alphaBlendOp=VK_BLEND_OP_ADD;
        VkPipelineColorBlendStateCreateInfo bs{VK_STRUCTURE_TYPE_PIPELINE_COLOR_BLEND_STATE_CREATE_INFO};bs.attachmentCount=1;bs.pAttachments=&blend;
        VkGraphicsPipelineCreateInfo gp{VK_STRUCTURE_TYPE_GRAPHICS_PIPELINE_CREATE_INFO};gp.stageCount=2;gp.pStages=sh;gp.pVertexInputState=&vi;gp.pInputAssemblyState=&ia;gp.pViewportState=&vp;gp.pRasterizationState=&rs;gp.pMultisampleState=&ms;gp.pDepthStencilState=&ds;gp.pColorBlendState=&bs;gp.pDynamicState=&dy;gp.layout=layout;gp.renderPass=pass;
        for(size_t i=0;i<pipes.size();++i){ds.depthTestEnable=i!=overlay;ds.depthWriteEnable=i==opaque;blend.blendEnable=i!=opaque;VM(vkCreateGraphicsPipelines(device,VK_NULL_HANDLE,1,&gp,nullptr,&pipes[i]));}
    }
    bool recreate(uint32_t w,uint32_t h){
        if(!w||!h)return false;
        VkSurfaceCapabilitiesKHR cap{};VM(vkGetPhysicalDeviceSurfaceCapabilitiesKHR(physical,surface,&cap));
        auto e=cap.currentExtent;if(e.width==UINT32_MAX)e={std::clamp(w,cap.minImageExtent.width,cap.maxImageExtent.width),std::clamp(h,cap.minImageExtent.height,cap.maxImageExtent.height)};
        if(!e.width||!e.height)return false;
        VM(vkDeviceWaitIdle(device));clearSwap();extent=e;
        uint32_t n{};VM(vkGetPhysicalDeviceSurfaceFormatsKHR(physical,surface,&n,nullptr));if(!n)throw std::runtime_error("No current surface format");std::vector<VkSurfaceFormatKHR> formats(n);VM(vkGetPhysicalDeviceSurfaceFormatsKHR(physical,surface,&n,formats.data()));
        VkSurfaceFormatKHR f=formats[0];bool supported=false;
        for(auto pref:{VK_FORMAT_B8G8R8A8_SRGB,VK_FORMAT_R8G8B8A8_SRGB,VK_FORMAT_B8G8R8A8_UNORM,VK_FORMAT_R8G8B8A8_UNORM}){
            auto it=std::find_if(formats.begin(),formats.end(),[&](auto x){return (x.format==pref||x.format==VK_FORMAT_UNDEFINED)&&x.colorSpace==VK_COLOR_SPACE_SRGB_NONLINEAR_KHR;});if(it!=formats.end()){f={pref,it->colorSpace};supported=true;break;}}
        if(!supported || !(cap.supportedUsageFlags&VK_IMAGE_USAGE_COLOR_ATTACHMENT_BIT))throw std::runtime_error("Surface does not support an SDR RGBA/BGRA color attachment");
        format=f.format;n=cap.minImageCount+1;if(cap.maxImageCount)n=std::min(n,cap.maxImageCount);
        uint32_t families[]={g,p};VkSwapchainCreateInfoKHR sc{VK_STRUCTURE_TYPE_SWAPCHAIN_CREATE_INFO_KHR};sc.surface=surface;sc.minImageCount=n;sc.imageFormat=format;sc.imageColorSpace=f.colorSpace;sc.imageExtent=e;sc.imageArrayLayers=1;sc.imageUsage=VK_IMAGE_USAGE_COLOR_ATTACHMENT_BIT;sc.imageSharingMode=g==p?VK_SHARING_MODE_EXCLUSIVE:VK_SHARING_MODE_CONCURRENT;sc.queueFamilyIndexCount=g==p?0u:2u;sc.pQueueFamilyIndices=g==p?nullptr:families;sc.preTransform=cap.currentTransform;sc.presentMode=VK_PRESENT_MODE_FIFO_KHR;sc.clipped=VK_TRUE;
        for(auto alpha:{VK_COMPOSITE_ALPHA_OPAQUE_BIT_KHR,VK_COMPOSITE_ALPHA_PRE_MULTIPLIED_BIT_KHR,VK_COMPOSITE_ALPHA_POST_MULTIPLIED_BIT_KHR,VK_COMPOSITE_ALPHA_INHERIT_BIT_KHR})if(cap.supportedCompositeAlpha&alpha){sc.compositeAlpha=alpha;break;}
        auto result=vkCreateSwapchainKHR(device,&sc,nullptr,&swap);if(result==VK_ERROR_OUT_OF_DATE_KHR)return false;VM(result);
        VM(vkGetSwapchainImagesKHR(device,swap,&n,nullptr));std::vector<VkImage> images(n);VM(vkGetSwapchainImagesKHR(device,swap,&n,images.data()));frames.resize(n);pipelines();
        image(depth,e.width,e.height,depthFormat,VK_IMAGE_USAGE_DEPTH_STENCIL_ATTACHMENT_BIT,VK_IMAGE_ASPECT_DEPTH_BIT);
        for(uint32_t i=0;i<n;++i){auto& b=frames[i];b.view=view(images[i],format,VK_IMAGE_ASPECT_COLOR_BIT);b.done=semaphore();VkImageView at[]={b.view,depth.view};VkFramebufferCreateInfo fb{VK_STRUCTURE_TYPE_FRAMEBUFFER_CREATE_INFO};fb.renderPass=pass;fb.attachmentCount=2;fb.pAttachments=at;fb.width=e.width;fb.height=e.height;fb.layers=1;VM(vkCreateFramebuffer(device,&fb,nullptr,&b.frame));}
        dirty=false;log<<"Swapchain: "<<e.width<<'x'<<e.height<<" images="<<n<<" format="<<format<<std::endl;return true;
    }
    bool draw(const std::vector<Vertex>& v,uint32_t background,uint32_t solidEnd,uint32_t effectsEnd,uint32_t hudStart,uint32_t hudTop,uint32_t hudBottom){
        VM(vkWaitForFences(device,1,&fence,VK_TRUE,UINT64_MAX));
        uint32_t id{};auto r=vkAcquireNextImageKHR(device,swap,40000000,acquired,VK_NULL_HANDLE,&id);
        if(r==VK_ERROR_OUT_OF_DATE_KHR){dirty=true;return false;}if(r==VK_TIMEOUT||r==VK_NOT_READY)return false;if(r!=VK_SUBOPTIMAL_KHR)VM(r);else dirty=true;
        auto& f=frames.at(id);VkDeviceSize size=VkDeviceSize(v.size())*sizeof(Vertex);
        if(size>stream.capacity){drop(stream);buffer(stream,std::max(size,VkDeviceSize(4)*1024*1024),VK_BUFFER_USAGE_VERTEX_BUFFER_BIT);}std::memcpy(stream.cpu,v.data(),static_cast<size_t>(size));
        begin();VkClearValue clear[2]{};clear[0].color={{.008f,.012f,.035f,1}};clear[1].depthStencil={1,0};
        VkRenderPassBeginInfo rp{VK_STRUCTURE_TYPE_RENDER_PASS_BEGIN_INFO};rp.renderPass=pass;rp.framebuffer=f.frame;rp.renderArea={{0,0},extent};rp.clearValueCount=2;rp.pClearValues=clear;
        vkCmdBeginRenderPass(cmd,&rp,VK_SUBPASS_CONTENTS_INLINE);VkViewport viewport{0,0,float(extent.width),float(extent.height),0,1};vkCmdSetViewport(cmd,0,1,&viewport);vkCmdSetScissor(cmd,0,1,&rp.renderArea);
        VkDeviceSize offset=0;vkCmdBindVertexBuffers(cmd,0,1,&stream.handle,&offset);vkCmdBindDescriptorSets(cmd,VK_PIPELINE_BIND_POINT_GRAPHICS,layout,0,1,&set,0,nullptr);
        vkCmdBindPipeline(cmd,VK_PIPELINE_BIND_POINT_GRAPHICS,pipes[overlay]);vkCmdDraw(cmd,background,1,0,0);
        // Clip world, accents and cell annotations to the playfield; leave
        // the background and the independently positioned HUD full-window.
        uint32_t top=std::min(hudTop,extent.height),bottom=extent.height-std::min(hudBottom,extent.height-top);
        VkRect2D field{{0,int32_t(top)},{extent.width,bottom-top}};vkCmdSetScissor(cmd,0,1,&field);
        vkCmdBindPipeline(cmd,VK_PIPELINE_BIND_POINT_GRAPHICS,pipes[opaque]);vkCmdDraw(cmd,solidEnd-background,1,background,0);
        if(effectsEnd>solidEnd){
            // Read opaque depth so accents behind Luna cannot tint the red cuts.
            // Do not write depth: the soft, overlapping accents still blend.
            vkCmdBindPipeline(cmd,VK_PIPELINE_BIND_POINT_GRAPHICS,pipes[worldEffects]);vkCmdDraw(cmd,effectsEnd-solidEnd,1,solidEnd,0);
        }
        vkCmdBindPipeline(cmd,VK_PIPELINE_BIND_POINT_GRAPHICS,pipes[overlay]);vkCmdDraw(cmd,hudStart-effectsEnd,1,effectsEnd,0);
        vkCmdSetScissor(cmd,0,1,&rp.renderArea);vkCmdDraw(cmd,uint32_t(v.size())-hudStart,1,hudStart,0);
        vkCmdEndRenderPass(cmd);VM(vkEndCommandBuffer(cmd));VM(vkResetFences(device,1,&fence));
        VkPipelineStageFlags stage=VK_PIPELINE_STAGE_COLOR_ATTACHMENT_OUTPUT_BIT;VkSubmitInfo s{VK_STRUCTURE_TYPE_SUBMIT_INFO};s.waitSemaphoreCount=1;s.pWaitSemaphores=&acquired;s.pWaitDstStageMask=&stage;s.commandBufferCount=1;s.pCommandBuffers=&cmd;s.signalSemaphoreCount=1;s.pSignalSemaphores=&f.done;VM(vkQueueSubmit(graphics,1,&s,fence));
        VkPresentInfoKHR pi{VK_STRUCTURE_TYPE_PRESENT_INFO_KHR};pi.waitSemaphoreCount=1;pi.pWaitSemaphores=&f.done;pi.swapchainCount=1;pi.pSwapchains=&swap;pi.pImageIndices=&id;r=vkQueuePresentKHR(present,&pi);if(r==VK_ERROR_OUT_OF_DATE_KHR||r==VK_SUBOPTIMAL_KHR)dirty=true;else VM(r);
        return !dirty;
    }
};
}